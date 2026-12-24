// json.place I-Regexp (RFC 9485), for JSONPath's match() and search(): the
// grammar parsed exactly -- ^ and $ are characters, not anchors; no \d, no
// back-references, no look-around; "." is any character but \n and \r -- and
// matched by a Thompson NFA over code points, so time grows with the text
// times the pattern and never explodes: (a+)+ against "aaaa...!" is linear.
// compileIRegexp(src) -> a matcher, or null for a pattern that is not
// I-Regexp; one that is, but past MAX_STATES states or MAX_NEST groups
// deep, throws (TooLarge: a limit of this engine, not a false match).
// matcher.test(string, whole, tick): whole = match() (the whole string),
// else search() (any substring); tick(n) is told the work done; matcher.size
// is the states built (the work of compiling it).
// Pure; Node-testable.

const MAX_STATES = 100000;
const MAX_NEST = 200;
export class TooLarge extends Error {}

export function compileIRegexp(src) {
  let ast;
  try {
    const p = { cps: Array.from(src, (c) => c.codePointAt(0)), i: 0, depth: 0 };
    ast = alternation(p);
    if (p.i < p.cps.length) return null; // (an unmatched ")")
  } catch (e) { if (e === BAD) return null; throw e; }
  const { start, size } = build(ast);
  return { test: (s, whole, tick) => run(start, s, whole, tick), size };
}

// -- the grammar (RFC 9485 section 3) ---------------------------------------
const BAD = Symbol('not I-Regexp');
const bad = () => { throw BAD; };
const ch = (c) => c.codePointAt(0);
const META = new Set([...'()*+.?[\\]{|}'].map(ch)); // (not a NormalChar)
// \ followed by one of these is that character (SingleCharEsc), \n \r \t too
const SINGLE = new Map([...'()*+-.?[\\]^{|}'].map((c) => [ch(c), ch(c)]).concat([[ch('n'), 10], [ch('r'), 13], [ch('t'), 9]]));
const CATEGORIES = { L: 'lmotu', M: 'cen', N: 'dlo', P: 'cdefios', Z: 'lps', S: 'ckmo', C: 'cfno' };

function alternation(p) {
  const list = [branch(p)];
  while (p.cps[p.i] === ch('|')) { p.i++; list.push(branch(p)); }
  return list.length === 1 ? list[0] : { t: 'alt', list };
}
function branch(p) {
  const seq = [];
  while (p.i < p.cps.length && p.cps[p.i] !== ch('|') && p.cps[p.i] !== ch(')')) seq.push(piece(p));
  return { t: 'seq', seq };
}
function piece(p) {
  const atom = atomOf(p);
  const c = p.cps[p.i];
  if (c === ch('*')) { p.i++; return { t: 'rep', atom, min: 0, max: Infinity }; }
  if (c === ch('+')) { p.i++; return { t: 'rep', atom, min: 1, max: Infinity }; }
  if (c === ch('?')) { p.i++; return { t: 'rep', atom, min: 0, max: 1 }; }
  if (c === ch('{')) {
    p.i++;
    const min = digits(p);
    let max = min;
    if (p.cps[p.i] === ch(',')) { p.i++; max = p.cps[p.i] === ch('}') ? Infinity : digits(p); }
    if (p.cps[p.i++] !== ch('}') || max < min) bad();
    return { t: 'rep', atom, min, max };
  }
  return atom;
}
function digits(p) {
  let n = '', c;
  while ((c = p.cps[p.i]) >= 48 && c <= 57) { n += String.fromCodePoint(c); p.i++; }
  if (!n) bad();
  return Number(n);
}
function atomOf(p) {
  const c = p.cps[p.i];
  if (c === undefined) bad();
  if (c === ch('(')) {
    p.i++;
    if (++p.depth > MAX_NEST) throw new TooLarge(`the pattern nests groups more than ${MAX_NEST} deep`);
    const inner = alternation(p);
    if (p.cps[p.i++] !== ch(')')) bad();
    p.depth--;
    return inner;
  }
  if (c === ch('.')) { p.i++; return { t: 'set', test: (x) => x !== 10 && x !== 13 }; }
  if (c === ch('[')) return charClass(p);
  if (c === ch('\\')) { const e = escape(p); return typeof e === 'number' ? { t: 'char', c: e } : { t: 'set', test: e }; }
  if (META.has(c) || (c >= 0xd800 && c <= 0xdfff)) bad();
  p.i++;
  return { t: 'char', c };
}
// after a "\": a character (SingleCharEsc) or a test (\p{..} / \P{..})
function escape(p) {
  p.i++;
  const c = p.cps[p.i++];
  if (SINGLE.has(c)) return SINGLE.get(c);
  if (c === ch('p') || c === ch('P')) {
    if (p.cps[p.i++] !== ch('{')) bad();
    let name = '';
    while (p.i < p.cps.length && p.cps[p.i] !== ch('}')) name += String.fromCodePoint(p.cps[p.i++]);
    if (p.cps[p.i++] !== ch('}')) bad();
    const sub = CATEGORIES[name[0]];
    if (!sub || name.length > 2 || (name.length === 2 && !sub.includes(name[1]))) bad();
    const re = new RegExp(`^\\p{${name}}$`, 'u');
    const yes = (x) => re.test(String.fromCodePoint(x));
    return c === ch('p') ? yes : (x) => !yes(x);
  }
  return bad();
}
function charClass(p) {
  p.i++; // [
  let neg = false;
  if (p.cps[p.i] === ch('^')) { neg = true; p.i++; }
  const items = []; // [lo, hi] ranges and tests
  let first = true;
  for (;;) {
    const c = p.cps[p.i];
    if (c === undefined) bad();
    if (c === ch(']') && !first) { p.i++; break; }
    if (c === ch('-')) {
      // (a "-" only first or last)
      if (first || p.cps[p.i + 1] === ch(']')) { p.i++; items.push([45, 45]); first = false; continue; }
      bad();
    }
    const lo = classChar(p);
    first = false;
    if (typeof lo !== 'number') { items.push(lo); continue; }
    if (p.cps[p.i] === ch('-') && p.cps[p.i + 1] !== ch(']') && p.cps[p.i + 1] !== undefined) {
      p.i++;
      const hi = classChar(p);
      if (typeof hi !== 'number' || hi < lo) bad();
      items.push([lo, hi]);
    } else items.push([lo, lo]);
  }
  const has = (x) => items.some((it) => (typeof it === 'function' ? it(x) : x >= it[0] && x <= it[1]));
  return { t: 'set', test: neg ? (x) => !has(x) : has, cost: (items.filter((it) => typeof it === 'function').length >> 3) + (items.length >> 6) }; /* (a \p{..} item a RegExp test, an eighth of a step -- at a quarter a 5-category class on 250k messages, 2 s, was stopped; a range a comparison, a 64th (a 22-item class was 1.48x the steps for no more time at a 16th) -- [a-zA-Z0-9_-] on 100k words was stopped at one each; a class of 20,000 characters ran 51 s at none) */
}
// a character in a class: any but - [ \ ] (CCchar), or an escape
function classChar(p) {
  const c = p.cps[p.i];
  if (c === ch('\\')) return escape(p);
  if (c === ch('[') || c === ch(']') || c === ch('-') || c === undefined || (c >= 0xd800 && c <= 0xdfff)) bad();
  p.i++;
  return c;
}

// -- the automaton -----------------------------------------------------------
// a state: { test: cp -> bool, next } or { eps: [states] } or { accept: true }
function build(ast) {
  let count = 0, copies = 0;
  const tooLarge = () => { throw new TooLarge(`the pattern needs more than ${MAX_STATES.toLocaleString('en')} states`); };
  const state = (s) => { if (++count > MAX_STATES) tooLarge(); return s; };
  const make = (n, next) => {
    switch (n.t) {
      case 'char': return state({ test: (x) => x === n.c, next });
      case 'set': return state({ test: n.test, next, cost: n.cost });
      // (each target once: 50,000 empty branches, (||||...)*, all lead to
      // the same state -- a step walked every edge, uncounted, for 35 s)
      case 'alt': return state({ eps: [...new Set(n.list.map((b) => make(b, next)))] });
      case 'seq': { let s = next; for (let i = n.seq.length - 1; i >= 0; i--) s = make(n.seq[i], s); return s; }
      case 'rep': {
        // (each copy counted, even of an atom with no state: (){1000000000})
        if (n.min > MAX_STATES || (n.max !== Infinity && n.max > MAX_STATES)) tooLarge();
        const copy = () => { if (++copies > MAX_STATES) tooLarge(); };
        let s = next;
        if (n.max === Infinity) { const loop = state({ eps: [] }); loop.eps.push(make(n.atom, loop), next); s = loop; }
        else for (let k = 0; k < n.max - n.min; k++) { copy(); s = state({ eps: [make(n.atom, s), next] }); }
        for (let k = 0; k < n.min; k++) { copy(); s = make(n.atom, s); }
        return s;
      }
    }
    return next;
  };
  const start = make(ast, state({ accept: true }));
  return { start, size: count + copies };
}
function run(start, s, whole, tick) {
  let gen = 0, walked = 0, pushed = 0;
  // (every state visited counts toward the caller's limit, the empty steps
  // too: ()*()*()*... has few live states and many empty ones, and a pattern
  // taken from the document ran for minutes on one string, uncounted)
  const add = (list, st) => {
    const stack = [st];
    while (stack.length) {
      const x = stack.pop();
      pushed++;
      if (x.mark === gen) continue;
      x.mark = gen;
      walked++; // (a state reached again this step is no work: counted once)
      if (x.eps) for (let i = x.eps.length - 1; i >= 0; i--) stack.push(x.eps[i]);
      else list.push(x);
    }
  };
  gen = Symbol(); // (marks: one per step, never equal to an older one)
  let cur = [];
  add(cur, start);
  for (const c of s) {
    if (!whole && cur.some((x) => x.accept)) return true;
    gen = Symbol();
    const next = [];
    let tests = 0;
    for (const x of cur) if (x.test) { if (x.cost) tests += x.cost; /* (a character's state has none: undefined made the count NaN, no limit ever reached) */ if (x.test(c.codePointAt(0))) add(next, x.next); } /* (cost: set by the class -- an eighth of a step a \p{..} item, a 64th a range) */
    if (!whole) add(next, start);
    // (the states this step reached, live ones included; and the edges
    // followed, at a sixteenth -- reaching a state again is cheap, not free)
    if (tick) { tick(walked + (pushed >> 4) + tests + 1); walked = 0; pushed = 0; }
    cur = next;
    if (!cur.length) return false;
  }
  return cur.some((x) => x.accept);
}
