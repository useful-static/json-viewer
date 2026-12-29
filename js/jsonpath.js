// json.place JSONPath (RFC 9535) over a plain JS value: $ and @, .name and
// ['name'], [index], [*] and .*, slices [start:end:step] (a negative step
// walks back), unions [a,b], descendants ..x, and filters [?expr] -- ||, &&,
// !, ( ), comparisons == != < <= > >= with RFC semantics (different types are
// never ordered; a missing value equals only a missing one), existence tests,
// and the functions length, count, match, search, value (I-Regexp, RFC 9485:
// iregexp.js). Accepted beyond the RFC: white space around the query, one
// without its leading $ (".a", "a.b"), a - inside a .name, and the [?(...)]
// form most JSONPath tools write (it is a parenthesized filter).
// A number literal is read exactly (tree-query numberOf: a big integer is a
// BigInt, as the document's values are).
//
// Matches stream in order, depth first -- an object's members as a JS object
// lists them: integer-like keys ("2") first, then the rest as written -- and
// at most cap are kept (then
// result.more), and a query doing more than LIMIT steps stops with an error,
// so a query like $..a..a..a on a deep document cannot take the worker down.
// Each match: { path (as path.js jsonPath shows one), parts, value }.
// Pure; Node-testable.

import { numberOf, Decimal, numCompare } from './tree-query.js';
import { jsonPath as showPath } from './path.js';
import { compileIRegexp, TooLarge } from './iregexp.js';

const LIMIT = 20e6;
// (past LIMIT, the budget is 8 steps a node of the document -- counted
// once, then: a filter over every node of a 57 MB document, 13M of them, is
// linear and was stopped at 20M; $..a..a..a still is, its work the square --
// and TIME at most, looked at each CHUNK steps: a class of 9 \p{..} searched
// on each of 52M items took 99 s at 8 a node, past the page's 2 minutes)
const TIME = 30000, CHUNK = 1e5; // (the clock each 100k steps: a step that took 10 us -- a 1000-digit BigInt against a Decimal, its digits made again each time -- ran 39.7 s at 1M)
// (the time looked at from the first CHUNK: two 10M-digit numbers compared on
// each of 100k items ran 70 s under 20M steps, the clock never read)
function over(ctx) {
  if (Date.now() - ctx.t0 > TIME) { ctx.timedOut = true; return true; }
  if (!ctx.cap && ctx.steps > LIMIT) {
    let n = 0; const st = [ctx.root];
    while (st.length) { const v = st.pop(); n++; if (v && typeof v === 'object' && !(v instanceof Decimal)) { if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) st.push(v[i]); } else for (const k in v) if (Object.hasOwn(v, k)) st.push(v[k]); } }
    ctx.cap = Math.max(LIMIT, n * 8);
  }
  const cap = ctx.cap || LIMIT;
  if (ctx.steps > cap) return true;
  ctx.limit = Math.min(cap, ctx.steps + CHUNK);
  return false;
}
function stopped(ctx) {
  return new Error(`JSONPath: stopped after ${ctx.timedOut ? `${TIME / 1000} s` : `${(ctx.cap || LIMIT).toLocaleString('en')} steps`} -- the query does too much work on this document`);
}
const NOTHING = Symbol('nothing');
const STOP = Symbol('stop');

export function jsonPath(value, expr, opts = {}) {
  const cap = opts.cap ?? Infinity;
  const q = parseQuery(expr);
  const out = [];
  const ctx = { root: value, steps: 0, limit: CHUNK, cap: 0, t0: Date.now(), timedOut: false };
  const parts = [];
  try {
    run(q.segs, 0, value, parts, ctx, (v) => {
      if (out.length >= cap) throw STOP;
      const p = parts.slice();
      const path = showPath(p);
      tick(ctx, path.length >> 4); // (a 1M-character key written for each of 1000 matches: 15 s, uncounted)
      out.push({ path, parts: p, value: v });
    });
  } catch (err) {
    if (err !== STOP) throw err;
    out.more = true;
  }
  if (ctx.badRegex != null) out.badRegex = ctx.badRegex;
  return out;
}

// -- parsing ---------------------------------------------------------------
class Syntax extends Error {}
// (a jq filter typed here: said, as the jq box says it of a JSONPath)
function parseQuery(expr) {
  try { return parse(expr); } catch (e) {
    if (!(e instanceof Syntax)) throw e;
    const t = String(expr).trim(), bare = t.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, '""');
    const jq = /(?:^|[^|])\|(?!\|)|\b(?:map|select|sort_by|group_by|del|to_entries)\s*\(/.test(bare);
    if (jq) throw new Syntax(e.message + ' — this reads as a jq filter: type it in the jq box below' + (t[0] !== '$' ? '' : /^\$\.(?!\.)/.test(t) ? ', without the $' : ', with a . for the $')); // (with it, that box says it is a JSONPath; $[] and $ | keys without it are no filter either)
    // (jq's dot before the [ goes too: .[*] is no JSONPath)
    // (compared with [] or {}, which no JSONPath can be: "each item is [*] here: $[?@.a==[*]]" was refused in its turn)
    if (/[!=]=\s*(?:\[\s*\]|\{\s*\})/.test(bare)) throw new Syntax(e.message + ' — an array or object cannot be written in a filter; for an empty one: length(…) == 0');
    if (/\[\]/.test(bare)) { const fix = t === bare && t.length <= 200 ? t.replace(/(?<!\.)\.\[\]|\[\]/g, '[*]') : ''; let ok = false; try { if (fix) { parse(fix); ok = true; } } catch { /* (another fault besides: not offered) */ } throw new Syntax(e.message + ' — each item is [*] here, not []' + (ok ? `: ${fix}` : '')); }
    // (the older spelling of "counted from the end", a script: $..book[(@.length-1)])
    { const m = /\[\s*\(\s*@\.length\s*-\s*([1-9]\d{0,8})\s*\)\s*\]/.exec(bare); if (m) throw new Syntax(`${e.message} — counted from the end it is [-${m[1]}] here`); }
    throw e;
  }
}
function parse(expr) {
  const raw = String(expr ?? '');
  let s = raw.trim();
  if (!s) throw new Error('JSONPath: empty query');
  // (positions said in the query as typed: "a[" was "at character 5", counted
  // past the "$." put before it and the spaces trimmed)
  let off = raw.length - raw.trimStart().length;
  // ("@.id", "'a'", "1" whole: "a name after . at character 1" named a "." not typed)
  if (s[0] === '@') throw new Syntax('JSONPath: a query starts with $ — @ is the current node, inside a filter [?…] only');
  if (s[0] !== '$' && s[0] !== '.' && s[0] !== '[' && s[0] !== '*' && !nameFirst(s[0])) throw new Syntax(`JSONPath: a query starts with $ (or a name, as $.name) — not ${JSON.stringify(s[0])}`);
  if (s[0] !== '$') { const pre = '$' + (s[0] === '.' || s[0] === '[' ? '' : '.'); off -= pre.length; s = pre + s; } // (lenient: "a.b", ".a")
  const p = { s, i: 1, off, raw };
  const segs = segments(p);
  ws(p);
  if (p.i < s.length) fail(p, 'unexpected ' + JSON.stringify(s[p.i]));
  return { segs };
}
// (by character as typed: an emoji before it counted 2 -- "at character 8" over the note's "at 7")
// (what was expected, said so: "a name after "." at character 3" read as what is there)
const EXPECTED = /^(?:an? (?!comparison after|low surrogate \(\\u[0-9a-fA-F]{4}\) only)|the closing |four hex |"==")/;
const saidOf = (msg) => (/^match\(@/.test(msg) ? 'use ' : EXPECTED.test(msg) ? 'expected ' : '') + msg; // ("use match() takes 2 arguments")
function fail(p, msg) { const k = p.i + (p.off || 0); throw new Syntax(`JSONPath: ${saidOf(msg)} at character ${k <= 0 ? 1 : p.raw ? [...p.raw.slice(0, k)].length + 1 : k + 1}`); }
function ws(p) { while (p.i < p.s.length && ' \t\n\r'.includes(p.s[p.i])) p.i++; }

function segments(p) {
  const segs = [];
  for (;;) {
    const back = p.i;
    ws(p);
    const s = p.s;
    if (s[p.i] === '.' && s[p.i + 1] === '.') {
      p.i += 2;
      if (s[p.i] === '[') segs.push({ desc: true, sels: bracket(p) });
      else if (s[p.i] === '*') { p.i++; segs.push({ desc: true, sels: [{ t: '*' }] }); }
      else segs.push({ desc: true, sels: [{ t: 'name', name: shorthand(p) }] });
    } else if (s[p.i] === '.') {
      p.i++;
      if (s[p.i] === '*') { p.i++; segs.push({ desc: false, sels: [{ t: '*' }] }); }
      else segs.push({ desc: false, sels: [{ t: 'name', name: shorthand(p) }] });
    } else if (s[p.i] === '[') {
      segs.push({ desc: false, sels: bracket(p) });
    } else { p.i = back; return segs; }
  }
}
const nameFirst = (c) => /[A-Za-z_]/.test(c) || c.charCodeAt(0) >= 0x80;
function shorthand(p) {
  const s = p.s, at = p.i;
  if (p.i >= s.length || !nameFirst(s[p.i])) fail(p, 'a name after "."');
  while (p.i < s.length && (nameFirst(s[p.i]) || /[0-9-]/.test(s[p.i]))) p.i++;
  return s.slice(at, p.i);
}
function bracket(p) {
  p.i++; // [
  const sels = [];
  for (;;) {
    ws(p);
    sels.push(selector(p));
    ws(p);
    if (p.s[p.i] === ',') { p.i++; continue; }
    if (p.s[p.i] === ']') { p.i++; return sels; }
    fail(p, p.i >= p.s.length ? 'a "]"' : 'a "," or "]" instead of ' + JSON.stringify(p.s[p.i]));
  }
}
function selector(p) {
  const c = p.s[p.i];
  if (c === "'" || c === '"') return { t: 'name', name: string(p) };
  if (c === '*') { p.i++; return { t: '*' }; }
  if (c === '?') { p.i++; ws(p); return { t: '?', test: logicalOr(p) }; }
  if (c === ':' || c === '-' || (c >= '0' && c <= '9')) {
    const a = c === ':' ? undefined : int(p);
    ws(p);
    if (p.s[p.i] !== ':') { if (a === undefined) fail(p, 'an index'); return { t: 'index', index: a }; }
    p.i++; ws(p);
    const b = /[-0-9]/.test(p.s[p.i] || '') ? int(p) : undefined;
    ws(p);
    let step;
    if (p.s[p.i] === ':') { p.i++; ws(p); step = /[-0-9]/.test(p.s[p.i] || '') ? int(p) : undefined; }
    return { t: 'slice', start: a, end: b, step };
  }
  fail(p, 'a number, a name in quotes, * or ?(…)' + (p.i >= p.s.length ? '' : ' instead of ' + JSON.stringify(c)));
}
// an index or slice bound: a whole number, no leading zero, within +-(2^53 - 1)
function int(p) {
  const m = /^-?(?:0|[1-9][0-9]*)/.exec(p.s.slice(p.i, p.i + 40));
  if (!m || m[0] === '-0') fail(p, 'a whole number');
  if (/^[.eE]/.test(p.s[p.i + m[0].length] || '')) fail(p, 'a whole number (an index or a slice bound)');
  const n = Number(m[0]);
  if (!Number.isSafeInteger(n)) fail(p, 'a number within +-(2^53 - 1)');
  p.i += m[0].length;
  return n;
}
// a quoted string, its escapes read (\b \f \n \r \t \/ \\ \' \" \uXXXX)
function string(p) {
  const s = p.s, q = s[p.i++];
  let out = '';
  for (;;) {
    if (p.i >= s.length) fail(p, 'the closing ' + q);
    const c = s[p.i];
    if (c === q) { p.i++; return out; }
    if (c === '\\') {
      const e = s[p.i + 1];
      const simple = { b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', '/': '/', '\\': '\\' };
      if (e in simple) { out += simple[e]; p.i += 2; continue; }
      if (e === q) { out += q; p.i += 2; continue; }
      if (e === 'u') {
        const h = s.slice(p.i + 2, p.i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(h)) fail(p, 'four hex digits after \\u');
        const u = parseInt(h, 16);
        p.i += 6;
        // (a high surrogate only with a low one after it, as \uXXXX; a low one only so)
        if (u >= 0xdc00 && u <= 0xdfff) { p.i -= 6; fail(p, 'a low surrogate (\\u' + h + ') only after a high one'); }
        if (u >= 0xd800 && u <= 0xdbff) {
          const l = /^\\u([dD][c-fC-F][0-9a-fA-F]{2})/.exec(s.slice(p.i, p.i + 6));
          if (!l) fail(p, 'a low surrogate (\\uDC00 to \\uDFFF) after \\u' + h);
          out += String.fromCharCode(u, parseInt(l[1], 16)); p.i += 6; continue;
        }
        out += String.fromCharCode(u); continue;
      }
      fail(p, 'an escape (\\b \\f \\n \\r \\t \\/ \\\\ \\' + q + ' \\uXXXX)');
    }
    if (c.charCodeAt(0) < 0x20) fail(p, 'no control character in a string');
    out += c; p.i++;
  }
}

// filters: compiled to functions of (current node value, ctx)
function logicalOr(p) {
  const list = [logicalAnd(p)];
  for (;;) { ws(p); if (p.s.startsWith('||', p.i)) { p.i += 2; ws(p); list.push(logicalAnd(p)); } else break; }
  return list.length === 1 ? list[0] : (v, ctx) => list.some((f) => f(v, ctx));
}
function logicalAnd(p) {
  const list = [basic(p)];
  for (;;) { ws(p); if (p.s.startsWith('&&', p.i)) { p.i += 2; ws(p); list.push(basic(p)); } else break; }
  return list.length === 1 ? list[0] : (v, ctx) => list.every((f) => f(v, ctx));
}
const OPS = ['==', '!=', '<=', '>=', '<', '>'];
function basic(p) {
  ws(p);
  if (p.s[p.i] === '!') {
    p.i++; ws(p);
    if (p.s[p.i] === '(') { const f = paren(p); return (v, ctx) => !f(v, ctx); }
    const t = operand(p);
    // ("!@ == 1": ! takes a test, the comparison in parentheses -- "a , or ] instead of =" did not say it)
    { const q = p.i; ws(p); if (OPS.some((o) => p.s.startsWith(o, p.i))) fail(p, 'a comparison after ! needs parentheses: !(… == …)'); p.i = q; }
    const f = asTest(p, t);
    return (v, ctx) => !f(v, ctx);
  }
  if (p.s[p.i] === '(') return paren(p);
  // (a wrong operand said where it begins, as a function's argument is -- it was said after the right one)
  const a0 = p.i, a = operand(p);
  ws(p);
  const op = OPS.find((o) => p.s.startsWith(o, p.i));
  if (!op && (p.s[p.i] === '=' || p.s.startsWith('=~', p.i))) fail(p, p.s[p.i + 1] === '~' ? 'match(@.x, \'regex\') or search(...) for a regular expression (no =~)' : '"==" to compare (a single "=" is no operator)');
  if (!op) { const e = p.i; p.i = a0; const f = asTest(p, a); p.i = e; return f; }
  p.i += op.length; ws(p);
  const b0 = p.i, b = operand(p), end = p.i;
  p.i = a0; const fa = comparable(p, a); p.i = b0; const fb = comparable(p, b); p.i = end;
  return (v, ctx) => compare(fa(v, ctx), op, fb(v, ctx), ctx);
}
function paren(p) {
  p.i++; ws(p);
  const f = logicalOr(p);
  ws(p);
  if (p.s[p.i] !== ')') fail(p, 'a ")"');
  p.i++;
  return f;
}
const NUM = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?/y;
// an operand: { kind: 'literal' | 'query' | 'fn', ... }
function operand(p) {
  const s = p.s, c = s[p.i];
  if (c === '@' || c === '$') {
    p.i++;
    const segs = segments(p);
    const singular = segs.every((g) => !g.desc && g.sels.length === 1 && (g.sels[0].t === 'name' || g.sels[0].t === 'index'));
    return { kind: 'query', rel: c === '@', segs, singular };
  }
  if (c === "'" || c === '"') return { kind: 'literal', value: string(p) };
  NUM.lastIndex = p.i;
  const num = NUM.exec(s);
  if (num && (c === '-' || (c >= '0' && c <= '9'))) { p.i += num[0].length; return { kind: 'literal', value: numberOf(num[0], true) }; }
  for (const [w, value] of [['true', true], ['false', false], ['null', null]]) {
    if (s.startsWith(w, p.i) && !/[A-Za-z0-9_]/.test(s[p.i + w.length] || '')) { p.i += w.length; return { kind: 'literal', value }; }
  }
  const fn = /^[a-z][a-z0-9_]*(?=\()/.exec(s.slice(p.i, p.i + 40));
  if (fn) return call(p, fn[0]);
  // ("length (@)": the space said, not "a value instead of l")
  { const sp = /^([a-z][a-z0-9_]*)\s+\(/.exec(s.slice(p.i, p.i + 40)); if (sp && Object.hasOwn(FNS, sp[1])) fail(p, `no space between ${sp[1]} and its "("`); }
  fail(p, p.i >= s.length ? 'a value or a query' : 'a value or a query instead of ' + JSON.stringify(c));
}
// the standard functions: [argument types, result type]
const FNS = {
  length: [['value'], 'value'], count: [['nodes'], 'value'], value: [['nodes'], 'value'],
  match: [['value', 'value'], 'logical'], search: [['value', 'value'], 'logical'],
};
function call(p, name) {
  const at = p.i;
  p.i += name.length + 1; // (name(: no space between, RFC 9535 2.4)
  const sig = FNS[name];
  if (!sig) { p.i = at; fail(p, `no function ${name}() (length, count, match, search, value)`); }
  const args = [], starts = []; // starts: where each argument began -- a wrong one said there, not after the ")"
  ws(p);
  if (p.s[p.i] !== ')') {
    for (;;) {
      ws(p);
      starts.push(p.i); args.push(operand(p));
      ws(p);
      if (p.s[p.i] === ',') { p.i++; continue; }
      if (p.s[p.i] === ')') break;
      fail(p, 'a "," or ")"');
    }
  }
  p.i++;
  if (args.length !== sig[0].length) { p.i = at; fail(p, `${name}() takes ${sig[0].length} argument${sig[0].length > 1 ? 's' : ''}`); }
  const end = p.i;
  const fs = args.map((a, k) => { p.i = starts[k]; return sig[0][k] === 'nodes' ? nodesOf(p, a, name) : comparable(p, a); });
  p.i = end;
  const impl = IMPL[name];
  return { kind: 'fn', name, type: sig[1], run: (v, ctx) => impl(...fs.map((f) => f(v, ctx)), ctx) };
}
function nodesOf(p, a, name) {
  if (a.kind !== 'query') fail(p, `${name}() takes a query`);
  return (v, ctx) => { const got = []; run(a.segs, 0, a.rel ? v : ctx.root, null, ctx, (x) => got.push(x)); return got; };
}
// a value to compare: a literal, a singular query (its one value, or NOTHING),
// or a function giving a value
function comparable(p, a) {
  if (a.kind === 'literal') return () => a.value;
  if (a.kind === 'query') {
    if (!a.singular) fail(p, 'a query that names one value here (names and indexes only: no *, .., [?], slice or union)');
    return (v, ctx) => { let got = NOTHING; run(a.segs, 0, a.rel ? v : ctx.root, null, ctx, (x) => { got = x; }); return got; };
  }
  if (a.type !== 'value') fail(p, `${a.name}() is true or false, not a value to compare`);
  return a.run;
}
// a test: a query (does it select anything?) or a true/false function
function asTest(p, a) {
  if (a.kind === 'query') return (v, ctx) => { let any = false; try { run(a.segs, 0, a.rel ? v : ctx.root, null, ctx, () => { any = true; throw STOP; }); } catch (e) { if (e !== STOP) throw e; } return any; };
  if (a.kind === 'fn' && a.type === 'logical') return a.run;
  fail(p, a.kind === 'fn' ? `${a.name}() gives a value: compare it (${a.name}(...) > 0)` : 'a comparison (a value alone is no test)');
}

// -- evaluation --------------------------------------------------------------
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Decimal); // (a Decimal is a number)
const own = (v, k) => Object.hasOwn(v, k);
// segment k on, from value: emit(v) for each match (parts, when tracked, is its path)
function run(segs, k, value, parts, ctx, emit) {
  if (++ctx.steps > ctx.limit && over(ctx)) throw stopped(ctx);
  if (k === segs.length) { emit(value); return; }
  const seg = segs[k];
  const next = (v, part) => {
    if (parts) parts.push(part);
    run(segs, k + 1, v, parts, ctx, emit);
    if (parts) parts.pop();
  };
  if (!seg.desc) { for (const sel of seg.sels) select(sel, value, ctx, next); return; }
  // (descendants: the node and each below it, a node before those below it)
  const visit = (v) => {
    if (++ctx.steps > ctx.limit && over(ctx)) throw stopped(ctx);
    for (const sel of seg.sels) select(sel, v, ctx, next);
    if (Array.isArray(v)) for (let i = 0; i < v.length; i++) { if (parts) parts.push({ index: i }); visit(v[i]); if (parts) parts.pop(); }
    else if (isObj(v)) for (const key of Object.keys(v)) { if (parts) parts.push({ key }); visit(v[key]); if (parts) parts.pop(); }
  };
  visit(value);
}
function select(sel, v, ctx, next) {
  switch (sel.t) {
    case 'name': if (isObj(v) && own(v, sel.name)) next(v[sel.name], { key: sel.name }); return;
    case '*':
      if (Array.isArray(v)) for (let i = 0; i < v.length; i++) next(v[i], { index: i });
      else if (isObj(v)) for (const key of Object.keys(v)) next(v[key], { key });
      return;
    case 'index': {
      if (!Array.isArray(v)) return;
      const i = sel.index < 0 ? v.length + sel.index : sel.index;
      if (i >= 0 && i < v.length) next(v[i], { index: i });
      return;
    }
    case 'slice': {
      if (!Array.isArray(v)) return;
      const len = v.length, step = sel.step ?? 1;
      if (step === 0) return;
      const norm = (i) => (i >= 0 ? i : len + i);
      if (step > 0) {
        const lo = Math.min(Math.max(norm(sel.start ?? 0), 0), len), hi = Math.min(Math.max(norm(sel.end ?? len), 0), len);
        for (let i = lo; i < hi; i += step) next(v[i], { index: i });
      } else {
        const hi = Math.min(Math.max(norm(sel.start ?? len - 1), -1), len - 1), lo = Math.min(Math.max(sel.end === undefined ? -1 : norm(sel.end), -1), len - 1);
        for (let i = hi; i > lo; i += step) next(v[i], { index: i });
      }
      return;
    }
    case '?':
      if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) if (sel.test(v[i], ctx)) next(v[i], { index: i }); }
      else if (isObj(v)) { for (const key of Object.keys(v)) if (sel.test(v[key], ctx)) next(v[key], { key }); }
  }
}

// comparisons (RFC 9535 2.3.5.2.2); each counts its work toward LIMIT
const isNum = (v) => typeof v === 'number' || typeof v === 'bigint' || v instanceof Decimal;
function tick(ctx, n) {
  if ((ctx.steps += n) > ctx.limit && over(ctx)) throw stopped(ctx);
}
// a Decimal's digits: compared one by one (a Number, a BigInt: a step)
const digitsOf = (v) => (v instanceof Decimal ? v.digits.length : 0); // (counted at a 512th: a memory compare, 9 ns a step at a 64th -- 18-digit numbers compared 6M times were stopped at a 16th)
// an object's keys listed: a quarter step a key, past 4096 (dictionary objects,
// slower) a step a key more -- 40-key templates on 1M items were stopped at two;
// smooth: 4096 and 4097 keys took the same time, the steps were 8x apart
const keysCost = (n) => (n > 4096 ? 1024 + (n - 4096) : n >> 2);
function equal(a, b, ctx) {
  tick(ctx, 1);
  if (a === NOTHING || b === NOTHING) return a === b;
  if (isNum(a) && isNum(b)) { tick(ctx, (digitsOf(a) + digitsOf(b)) >> 9); return numCompare(a, b) === 0; } // (Number, BigInt, Decimal: by value)
  if (isNum(a) || isNum(b)) return false;
  if (typeof a === 'string') { if (typeof b === 'string' && a.length === b.length) tick(ctx, a.length >> 10); return a === b; } /* (=== compares lengths first: unequal ones are a step; two equal copies all their characters, at memory speed -- a 1024th: a 16th stopped 2000 compares of 100k characters, 33 ms; a !== b here skipped them all: 112 s) */
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => equal(x, b[i], ctx));
  if (isObj(a)) {
    if (!isObj(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    tick(ctx, keysCost(ka.length + kb.length)); // (two objects of 1M keys on each of 100 items: 75 s, uncounted)
    return ka.length === kb.length && ka.every((k) => own(b, k) && equal(a[k], b[k], ctx));
  }
  return a === b;
}
function less(a, b, ctx) {
  tick(ctx, 1);
  if (isNum(a) && isNum(b)) { tick(ctx, (digitsOf(a) + digitsOf(b)) >> 9); return numCompare(a, b) < 0; }
  if (typeof a === 'string' && typeof b === 'string') return codePointLess(a, b, ctx);
  return false;
}
// (strings order by code point: UTF-16 units would put U+FF61 after U+1F600)
function codePointLess(a, b, ctx) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  tick(ctx, i >> 4);
  if (i === n) return a.length < b.length;
  const low = (c) => c >= 0xdc00 && c <= 0xdfff;
  if (i > 0 && low(a.charCodeAt(i)) && low(b.charCodeAt(i))) i--;
  return a.codePointAt(i) < b.codePointAt(i);
}
function compare(a, op, b, ctx) {
  switch (op) {
    case '==': return equal(a, b, ctx);
    case '!=': return !equal(a, b, ctx);
    case '<': return less(a, b, ctx);
    case '>': return less(b, a, ctx);
    case '<=': return less(a, b, ctx) || equal(a, b, ctx);
    case '>=': return less(b, a, ctx) || equal(a, b, ctx);
  }
  return false;
}

// the functions (RFC 9535 2.4); match and search by I-Regexp (iregexp.js:
// linear time -- a JS RegExp backtracks, and (a+)+ hung the worker)
const regexps = new Map();
// (a compile is work too: its states, and its source read, counted)
function iRegexp(src, ctx) {
  if (regexps.has(src)) return regexps.get(src);
  tick(ctx, src.length);
  let re;
  try { re = compileIRegexp(src); } catch (e) { if (e instanceof TooLarge) throw new Error(`JSONPath: ${e.message}: ${previewJSON(src, 60)}`); throw e; }
  if (re) tick(ctx, re.size); // (null: not I-Regexp -- no match)
  if (regexps.size > 100) regexps.clear();
  regexps.set(src, re);
  return re;
}
const regexTest = (s, r, whole, ctx) => {
  if (typeof s !== 'string' || typeof r !== 'string') return false;
  const re = iRegexp(r, ctx);
  if (!re && ctx && ctx.badRegex == null) ctx.badRegex = r; // (said with the results: no match, by the RFC -- and why)
  return !!re && re.test(s, whole, (n) => tick(ctx, n));
};
const IMPL = {
  // (a string's characters counted as a comparison's are: length($.s) of 10M characters on each item ran uncounted)
  length: (v, ctx) => { if (typeof v === 'string') { tick(ctx, v.length >> 4); return [...v].length; } if (Array.isArray(v)) return v.length; if (isObj(v)) { const k = Object.keys(v); tick(ctx, keysCost(k.length)); return k.length; } return NOTHING; },
  count: (nodes) => nodes.length,
  value: (nodes) => (nodes.length === 1 ? nodes[0] : NOTHING),
  match: (s, r, ctx) => regexTest(s, r, true, ctx),
  search: (s, r, ctx) => regexTest(s, r, false, ctx),
};

// A match's value as one line of JSON, at most max chars (a big integer as its
// digits): built only that far, so a whole document matched ($) costs no more
// than its first max chars.
export function previewJSON(v, max = 300) {
  let out = '';
  const put = (t) => { out += t; if (out.length > max) throw STOP; };
  const w = (x) => {
    if (x === null) put('null');
    else if (typeof x === 'bigint' || x instanceof Decimal) put(String(x));
    else if (typeof x !== 'object') put(JSON.stringify(x) ?? 'null');
    else if (Array.isArray(x)) { put('['); x.forEach((y, i) => { if (i) put(','); w(y); }); put(']'); }
    else { put('{'); Object.keys(x).forEach((k, i) => { if (i) put(','); put(JSON.stringify(k) + ':'); w(x[k]); }); put('}'); }
  };
  try { w(v); return out; } catch (e) { if (e !== STOP) throw e; return out.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…'; }
}
