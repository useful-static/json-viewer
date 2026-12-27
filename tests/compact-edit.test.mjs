// An edit re-parses only the container around it (editCompact): its tree must
// equal a full parseCompact of the new text in every field -- arrays, line
// starts, node count, depth, duplicate keys and their order. When the full
// text does not parse it must answer null or INVALID, and INVALID only then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCompact, parseLoose, editCompact as editCompact0, settle, editStats, editWindow, BAIL, INVALID, lineCol } from '../js/json-compact.js';
// (an edited tree may hold its offset shift -- json-compact settle; these
// tests read its arrays whole, so each edit's tree is settled)
const editCompact = (...a) => { const r = editCompact0(...a); if (r && typeof r === 'object') settle(r); return r; };
import { PieceText } from '../js/piece-text.js';
import { formatC, formatCompact } from '../js/compact-query.js';
import { generatedDoc, fixtures, scalars } from './sample-docs.mjs';

const full = (t) => { try { return parseCompact(String(t)); } catch (e) { if (e === BAIL) return null; throw e; } };
const loose = (t) => parseLoose(String(t));

// Each chain runs three ways: the text a string (windows reach its end in
// these small documents), and as the worker holds it -- a PieceText -- with
// parse windows cut a few chars past where the parse must end, so a parse
// that fails at the cut runs again on the whole text. The outcome of every
// step (and so the tally) must be the same.
const MODES = [{ name: 'string' }, { name: 'pieces, pad 1', pieces: true, pad: 1 }, { name: 'pieces, pad 9', pieces: true, pad: 9 }];
function inMode(mode, f) {
  const pad0 = editWindow.pad, cut0 = editStats.cut, again0 = editStats.again;
  if (mode.pad) editWindow.pad = mode.pad;
  let tally;
  try { tally = f(); } finally { editWindow.pad = pad0; }
  // the cut windows, and the re-runs on the whole text, happened (and only with a pad)
  const cut = editStats.cut - cut0, again = editStats.again - again0;
  if (mode.pad) assert.ok(cut > 100 && again > 10 && again < cut, `${mode.name}: cut ${cut}, again ${again}`);
  else assert.equal(cut + again, 0, `${mode.name}: cut ${cut}, again ${again}`);
  return tally;
}
// c.text with [from, to) replaced, as the mode holds texts
const edited = (mode, T, from, to, ins) => (mode.pieces ? (typeof T === 'string' ? PieceText.of(T) : T).edit(from, to, ins) : T.slice(0, from) + ins + T.slice(to));
// a spliced tree, its text as a string (to compare with a full parse's)
// the tree as a whole-text parse makes it: a flat text, the arrays cut to len
// (an edit's arrays have room past it)
const ARRS = ['type', 'start', 'end', 'first', 'next', 'count', 'keyStart'];
const flat = (got) => {
  const out = { ...got, text: String(got.text) };
  for (const k of ARRS) out[k] = got[k].slice(0, got.len);
  return out;
};
const VALUES = ['0', '"s"', '{}', '[]', 'null', '-1.5e3', '"\\u00e9\\n"', '"😀"', '[1, {"a": 1, "a": [2,\n 3]}]',
  '{"x": {"y": {"z": [[[0]]]}}}', '{"doc": 1, "doc": 2, "k": {"k": 0, "k": 1}}', '[\n\n]', '{\r\n "p": true\r\n}'];

function edits(c, rnd) {
  const t = c.text, n = c.len;
  const node = () => rnd(n);
  switch (rnd(8)) {
    // brackets that re-nest the text around them: a container may now close
    // elsewhere, and the whole text can still parse
    case 6: { const v = node(); return [c.end[v], c.end[v], ['], [', '}, "z": {', ']', '[', '}', ', [', '"'][rnd(7)]]; }
    case 7: { const v = node(); return c.type[v] === 2 && c.count[v] > 1 ? [c.end[c.first[v]], c.end[c.first[v]], '], ['] : [c.start[v], c.start[v], '"']; }
    case 0: case 1: { const v = node(); return [c.start[v], c.end[v], VALUES[rnd(VALUES.length)]]; } // replace a value
    case 2: { const p = rnd(t.length + 1); return [p, p, [' ', '\n', '\r\n', '\t'][rnd(4)]]; } // whitespace anywhere
    case 3: { const p = rnd(t.length); return [p, Math.min(t.length, p + 1 + rnd(3)), '']; } // delete a few chars
    case 4: { const v = node(); return c.type[v] === 3 ? [c.start[v] + 1, c.start[v] + 1, 'é'] : [c.end[v], c.end[v], ', 7']; }
    default: { // a member or element added after a container's opening bracket
      const v = node();
      if (c.type[v] === 1) return [c.start[v] + 1, c.start[v] + 1, '"doc": [0],\n'];
      if (c.type[v] === 2) return [c.start[v] + 1, c.start[v] + 1, '{"a": 1, "a": 2}, '];
      return [c.start[v], c.end[v], '[[[[[[[[1]]]]]]]]'];
    }
  }
}

// Edits at the element level of long arrays re-parse only a run of elements
// (from the last one starting at or before the edit to the first one after
// it): elements deleted, inserted, duplicated, typed between or into, a
// stray char, a trailing comma, bad text that recovery skips. Each result
// equals a whole-text parse (strict, or recovered when the text has errors).
test('editCompact on long arrays: a run of elements equals a full parse', (t) => {
  const tallies = MODES.map((mode) => inMode(mode, () => longArrays(mode)));
  t.diagnostic(tallies[0]);
  for (let i = 1; i < MODES.length; i++) assert.equal(tallies[i], tallies[0], MODES[i].name);
});
function longArrays(mode) {
  let seed = 41;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % k; };
  const el = (i) => [`${i}`, `"s${i}"`, `{"id": ${i}, "t": [${i}, "x"]}`, `[${i}, [${i + 1}]]`, 'null', `{"k": {"k": ${i}}, "k": 1}`][i % 6];
  const minified = '[' + Array.from({ length: 120 }, (_, i) => el(i)).join(',') + ']';
  const docs = [['minified', minified], ['pretty', formatC(parseCompact(minified), { indent: 2 })], ['nested', `{"rows": ${minified}, "n": 1}`]];
  const runs0 = editStats.runs, moved0 = editStats.moved, grew0 = editStats.grew;
  let spliced = 0, broken = 0, invalid = 0, declined = 0;
  for (const [name, src] of docs) {
    let c = parseCompact(src);
    for (let step = 0; step < 150; step++) {
      // an element of the biggest array (the root's or "rows")
      const arr = c.type[0] === 2 ? 0 : (() => { for (let v = c.first[0]; v >= 0; v = c.next[v]) if (c.type[v] === 2) return v; return 0; })();
      const ids = []; for (let v = c.first[arr]; v >= 0; v = c.next[v]) ids.push(v);
      if (ids.length < 3) break;
      const a = ids[rnd(ids.length - 2)], b = ids[ids.indexOf(a) + 1 + rnd(2)];
      const T = c.text;
      const edit = [
        [c.start[a], c.start[b], ''], // elements deleted
        [c.start[a], c.start[a], T.slice(c.start[a], c.start[b])], // duplicated
        [c.start[a], c.start[a], 'x'], // a stray char at an element's start
        [c.end[a], c.end[a], ' x'], // bad text after an element
        [c.start[a], c.end[a], el(rnd(60))], // replaced
        [c.end[a], c.end[a], ', ' + el(rnd(60))], // inserted
        [c.start[a] + 1, c.start[a] + 1, rnd(2) ? '7' : ' '], // typed into
        [c.end[ids[ids.length - 1]], c.end[ids[ids.length - 1]], rnd(2) ? ',' : ', 5'], // at the end (a trailing comma)
        [c.start[b] - 1, c.start[b], ''], // the space or comma before an element
        [c.start[ids[ids.length - 1]], c.end[ids[ids.length - 1]], ''], // the last element, its comma left (trailing)
      ][rnd(10)];
      const [from, to, ins] = edit;
      const text = edited(mode, T, from, to, ins);
      const want = full(text) || loose(text);
      const got = editCompact(c, text, from, to);
      const where = `${mode.name}: ${name} step ${step} [${from},${to}) <- ${JSON.stringify(ins)}`;
      if (got === INVALID) { assert.ok(want.errors, `${where}: INVALID, but the text parses`); invalid++; }
      else if (got) { assert.deepEqual(flat(got), want, where); if (got.errors) broken++; else spliced++; }
      else declined++;
      c = got && got !== INVALID ? got : want;
      // back to valid text now and then (the chain would drift into one broken blob)
      if (c.errors && rnd(4) === 0) c = parseCompact(src);
    }
  }
  const runs = editStats.runs - runs0;
  // moved: node count changed within the arrays' room (the ids after shifted in place)
  const moved = editStats.moved - moved0, grew = editStats.grew - grew0;
  const tally = `runs ${runs}; spliced ${spliced}, with errors ${broken}, INVALID ${invalid}, declined ${declined}, moved ${moved} (grew ${grew})`;
  assert.ok(runs > 200 && spliced > 100 && broken > 50 && moved > 50 && grew > 20, tally);
  return tally;
}

test('editCompact equals a full parse after each of a chain of random edits', (t) => {
  const tallies = MODES.map((mode) => inMode(mode, () => strictChain(mode)));
  t.diagnostic(tallies[0]);
  for (let i = 1; i < MODES.length; i++) assert.equal(tallies[i], tallies[0], MODES[i].name);
});
function strictChain(mode) {
  let seed = 11;
  // the high bits: an LCG's low bits cycle (seed % 8 repeats every 8 calls)
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % k; };
  const gen = generatedDoc();
  const docs = [['generated', gen], ['generated pretty', formatC(parseCompact(gen), { indent: 2 })], ...fixtures(), ...scalars.map((s, i) => [`scalar ${i}`, s])];
  // an edit that breaks the text splices too (the container's own recovery):
  // that result must equal parseLoose of the whole text
  let spliced = 0, broke = 0, declined = 0, invalid = 0, renested = 0;
  for (const [name, src] of docs) {
    let c = parseCompact(src);
    for (let step = 0; step < 60; step++) {
      const [from, to, ins] = edits(c, rnd);
      const text = edited(mode, c.text, from, to, ins);
      const want = full(text);
      const got = editCompact(c, text, from, to);
      const where = `${mode.name}: ${name} step ${step} [${from},${to}) <- ${JSON.stringify(ins)}`;
      if (got === INVALID) { assert.equal(want, null, `${where}: INVALID, but the text parses`); invalid++; }
      else if (got && got.errors) { assert.equal(want, null, `${where}: errors, but the text parses`); assert.deepEqual(flat(got), loose(text), where); broke++; }
      else if (got) { assert.deepEqual(flat(got), want, where); spliced++; }
      else declined++;
      if (got === null && want) renested++; // declined, and only the full parse could tell it parses
      // the chain continues from the new text when it parses, or from the
      // spliced tree with errors (the splice consumed c)
      if (want) c = want; else if (got && got !== INVALID) c = got;
    }
  }
  const tally = `spliced ${spliced}, spliced with new errors ${broke}, INVALID ${invalid}, declined ${declined} (of which the text parsed: ${renested})`;
  // each path must actually carry its share, not decline them all
  // (the chain's mix moves with the recovery: a missing value leaves its , } ] to the container)
  assert.ok(spliced > 140 && broke > 100 && invalid > 0 && renested > 0, tally);
  return tally;
}

// A tree WITH syntax errors (parseLoose) splices too: the result must equal
// the whole text's tree -- parseCompact's when it parses, else parseLoose's,
// errors, their raising positions and the recovered values included.
test('editCompact on a tree with errors equals a full parse after each of a chain of random edits', (t) => {
  const tallies = MODES.map((mode) => inMode(mode, () => looseChain(mode)));
  t.diagnostic(tallies[0]);
  for (let i = 1; i < MODES.length; i++) assert.equal(tallies[i], tallies[0], MODES[i].name);
});
function looseChain(mode) {
  let seed = 23;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % k; };
  const treeOf = (s) => full(s) || loose(s);
  const gen = formatC(parseCompact(generatedDoc()), { indent: 2 });
  const stray = (s, k) => { const p = Math.floor(s.length * k); return s.slice(0, p) + ['x', ',', '"', '{', ']', "'q'", 'a:'][Math.floor(k * 70) % 7] + s.slice(p); };
  const docs = [['generated pretty', gen], ...fixtures()].flatMap(([name, s]) => [0.2, 0.5, 0.8].map((k) => [`${name} + stray @${k}`, stray(s, k)]))
    .concat([['bare keys', '{a: 1, "b": {c: [1, 2], "d": "x"}, e: [{"f": 1}]}'], ['quotes', "[{\"a\": 'x', \"b\": [1, 2, 3]}, {\"a\": \"\\q\", \"c\": {\"d\": 1}}]"]]);
  let looseSpliced = 0, fixed = 0, spliced = 0, invalid = 0;
  let started = 0;
  for (const [name, src] of docs) {
    let c = treeOf(src);
    if (!c.errors) continue; // the stray char landed inside a string: no error to start from
    started++;
    for (let step = 0; step < 120; step++) {
      // a third of the edits try a repair: an error node becomes 0, or the
      // character an error points at goes (the edit that leaves no error)
      let edit = edits(c, rnd);
      if (c.errors && rnd(3) === 0) {
        let v = 0; while (v < c.len && c.type[v] !== 8) v++;
        const e = c.errors.find((x) => x.severity === 'error');
        edit = v < c.len && rnd(2) ? [c.start[v], c.end[v], '0'] : [e.offset, Math.min(c.text.length, e.offset + 1), ''];
      }
      const [from, to, ins] = edit;
      const text = edited(mode, c.text, from, to, ins);
      const want = treeOf(text);
      if (!want) continue; // an empty text has no tree
      const wasLoose = !!c.errors;
      const got = editCompact(c, text, from, to);
      const where = `${mode.name}: ${name} step ${step} [${from},${to}) <- ${JSON.stringify(ins)}`;
      if (got === INVALID) { assert.ok(want.errors, `${where}: INVALID, but the text parses`); invalid++; }
      else if (got) {
        assert.deepEqual(flat(got), want, where);
        spliced++;
        if (wasLoose) { looseSpliced++; if (!got.errors) fixed++; }
      }
      c = want;
    }
  }
  const tally = `${started} broken documents; spliced ${spliced} (into a tree with errors ${looseSpliced}, of which left none ${fixed}), INVALID ${invalid}`;
  // (a chain that repairs its document goes on splicing into a valid tree)
  assert.ok(started >= 6 && looseSpliced > 60 && fixed > 0 && invalid > 40, tally);
  return tally;
}

// A container the text ended inside (its "unterminated" error is raised at
// the very end) is never spliced, even when the new text of its span parses:
// here the recovery read past "x" into "[2]" to the end of the text.
test('editCompact: a container without its closing bracket is not spliced', () => {
  const src = '[1 x [2]';
  const c = parseLoose(src);
  const text = '[1, 2]';
  assert.ok(c.errors.some((e) => e.message.startsWith('unterminated array')));
  const got = editCompact(c, text, 2, 6);
  assert.equal(got, null);
  assert.equal(parseCompact(text).len, 3);
});

// The smoke's path: edits that add nodes (arrays made with room), Format (a
// tree sharing type/first/next/count, room and all, with new exact-length
// start/end/keyStart), then edits again: each tree equals a whole-text parse.
test('editCompact: edit, Format, edit -- arrays of different lengths', () => {
  let text = '[{"a": 1}, {"b": [2, 3]}, "x"]', c = parseCompact(text);
  const insert = (at, s) => {
    const t = text.slice(0, at) + s + text.slice(at);
    const got = editCompact(c, t, at, at);
    assert.ok(got && !got.errors, `insert ${s} at ${at}`);
    assert.deepEqual(flat(got), parseCompact(t), `insert ${s} at ${at}`);
    text = t; c = got;
  };
  for (let round = 0; round < 4; round++) {
    insert(1, '{"q": [1, 2]}, ');
    insert(1, '[[0], {"r": null}], ');
    const f = formatCompact(c, { indent: round % 2 ? 2 : 0, minify: round % 2 === 0 });
    assert.deepEqual(f.compact.dups, parseCompact(f.text).dups);
    c = f.compact; text = f.text;
  }
});

test('editCompact: depth falls when the deepest value is replaced', () => {
  const src = '{"a": [[[[1]]]], "b": [2]}';
  const c = parseCompact(src);
  const at = src.indexOf('[[[[1]]]]');
  const text = src.slice(0, at) + '0' + src.slice(at + 9);
  const got = editCompact(c, text, at, at + 9);
  assert.deepEqual(flat(got), parseCompact(text));
  assert.equal(got.depth, 2); // was 5; now the 2 inside "b"
});

// (held: the reads a keystroke's reply and the tree's queries make, before
// the shift is applied, against a fresh parse of the same text)
test('an edited tree holding its offset shift reads as a fresh parse does', async () => {
  const { descC, childrenWindowC, locateC, atOffsetC, resolveC } = await import('../js/compact-query.js');
  const rows = Array.from({ length: 400 }, (_, i) => `  {"id": ${i}, "name": "n${i}",\n   "tags": ["a", "b"]}`).join(',\n');
  let text = `{"rows": [\n${rows}\n], "end": true}`, c = parseCompact(text);
  let held = 0;
  const at0 = (s, from) => text.indexOf(s, text.indexOf(from));
  for (const [s, from, ins] of [['5"', '"n5"', 'xyz'], ['"tags"', '"n7"', '\n   '], ['"name": "n9"', '"name": "n9"', '"q": 1, '], ['3"', '"n3"', '']]) {
    const at = at0(s, from);
    const t = text.slice(0, at) + ins + text.slice(at + (ins === '' ? 1 : 0));
    const r = editCompact0(c, t, at, at + (ins === '' ? 1 : 0));
    assert.ok(r && typeof r === 'object', 'spliced');
    if (r.shift) held++;
    const want = parseCompact(t);
    for (const parts of [[], [{ key: 'rows' }], [{ key: 'rows' }, { index: 300 }], [{ key: 'end' }]]) {
      assert.deepEqual(descC(r, resolveC(r, parts)), descC(want, resolveC(want, parts)), JSON.stringify(parts));
      assert.deepEqual(locateC(r, parts), locateC(want, parts));
    }
    assert.deepEqual(childrenWindowC(r, [{ key: 'rows' }, { index: 399 }], 0, 5), childrenWindowC(want, [{ key: 'rows' }, { index: 399 }], 0, 5));
    for (const off of [5, t.indexOf('"n398"'), t.length - 3]) assert.deepEqual(lineCol(r, off), lineCol(want, off));
    assert.deepEqual(atOffsetC(r, t.indexOf('"n398"') + 1), atOffsetC(want, t.indexOf('"n398"') + 1)); // (settles it)
    assert.equal(r.shift, undefined);
    // settled a slice at a time: exact at each step
    const q = t.indexOf('"tags"'), t2 = t.slice(0, q) + ' ' + t.slice(q), r2 = editCompact0(r, t2, q, q), w2 = parseCompact(t2), p2 = [{ key: 'rows' }, { index: 250 }];
    assert.ok(r2 && r2.shift, 'held');
    while (!settle(r2, 997)) assert.deepEqual(descC(r2, resolveC(r2, p2)), descC(w2, resolveC(w2, p2)));
    assert.deepEqual(descC(r2, resolveC(r2, p2)), descC(w2, resolveC(w2, p2)));
    text = t; c = parseCompact(t);
  }
  assert.ok(held >= 3, `held ${held}`);
});

test('parseLoose and parse keep at most 100,000 problems, count the rest; an edit on a cut tree re-parses', async () => {
  const { parse } = await import('../js/json-parse.js');
  const t = '{' + 'a,'.repeat(100000) + '}';
  const c = parseLoose(t);
  assert.equal(c.errors.length, 100000);
  // (three per "a,": an unquoted key, no colon, and a repeat of "a" -- each "a" its own
  // member since a missing value leaves the , to the object; every other one was swallowed)
  assert.equal(c.errors.length + c.errorsCut, 300000);
  assert.equal(c.ok, false);
  const p = parse(t);
  assert.equal(p.errors.length, 100000);
  assert.equal(p.errorsTotal, c.errors.length + c.errorsCut);
  assert.ok(editCompact0(c, t.slice(0, 1) + '"x":1,' + t.slice(1), 1, 1) === null); // (the merge needs every error)
  const small = parseLoose('{a,a}');
  assert.equal(small.errorsCut, undefined);
});

test('an edit merge past the error cap re-parses (null), as a fresh parse would cut', () => {
  // (three problems per "a," in an object)
  const t = '[{' + 'a,'.repeat(20000) + '}, {"k": 1}]';
  const c = parseLoose(t);
  assert.ok(c.errors.length < 100000 && !c.errorsCut);
  const at = t.lastIndexOf('{"k"') + 1;
  const t2 = t.slice(0, at) + 'a,'.repeat(15000) + t.slice(at);
  const r = editCompact0(c, t2, at, at);
  assert.ok(r === null, 'an edit tree with ' + (r && r.errors && r.errors.length) + ' errors'); // (not the tree: its printout is huge)
});

test('a recovered array: the element kept after an edited run is led to by a plain comma', () => {
  for (const [t, from, to, ins] of [['[[]}]', 1, 3, ''], ['[1}]', 1, 2, '3,'], ['[1, -}0]', 4, 5, '']]) {
    const next = t.slice(0, from) + ins + t.slice(to);
    const got = editCompact0(parseLoose(t), next, from, to);
    const want = parseLoose(next);
    assert.deepEqual(got ? got.errors : want.errors, want.errors, t);
  }
});

test('an object: an edit reads only the members around it, unless a key it had or has is another member\'s', () => {
  const big = '{' + Array.from({ length: 5000 }, (_, i) => `"k${i}": ${i}`).join(', ') + '}';
  const same = (a, b) => { assert.equal(a.len, b.len); for (const f of ['type', 'start', 'end', 'first', 'next', 'count', 'keyStart']) assert.deepEqual(Array.from(a[f].subarray(0, a.len)), Array.from(b[f].subarray(0, b.len)), f); assert.deepEqual(a.dups || [], b.dups || []); };
  const cases = [
    [big.indexOf('2500') , 0, '7', true],             // a value typed into
    [big.indexOf('"k10"'), 5, '"k11"', false],       // renamed onto a key the object has: a duplicate
    [big.indexOf('"k10"'), 5, '"new"', true],        // renamed to a key it does not
    [big.indexOf(', "k20"'), 0, ', "k3": 1', false],  // a member added with another's key
  ];
  for (const [from, len, ins, run] of cases) {
    let c = parseCompact(big);
    const next = big.slice(0, from) + ins + big.slice(from + len);
    const n0 = editStats.objRuns || 0;
    const got = editCompact0(c, next, from, from + len);
    settle(got);
    same(got, parseCompact(next));
    assert.equal((editStats.objRuns || 0) - n0, run ? 1 : 0, ins);
  }
  // a recovered object (a stray character in it): the run, the errors a fresh parse lists
  const broken = big.replace('"k4000": 4000', '"k4000": 4000 x');
  const at = broken.indexOf('1000'), next = broken.slice(0, at) + '9' + broken.slice(at);
  const n0 = editStats.objRuns || 0;
  const got = editCompact0(parseLoose(broken), next, at, at), want = parseLoose(next);
  settle(got);
  same(got, want);
  assert.deepEqual(got.errors.map((e) => [e.message, e.offset]), want.errors.map((e) => [e.message, e.offset]));
  assert.equal((editStats.objRuns || 0) - n0, 1);
});

test('editCompact: a comment or an odd space that touches the next key is listed once after an edit beside it', () => {
  for (const [t, at, ins, n] of [['{/* c */"a": 75}', 4, 'x', 1], ['{/* c */"a": 75}', 14, '1', 1], ['[1, /* c */{"k": 1, "l": 2}]', 17, '1', 1], ['{"a": 1,\u00a0"b": 2, "c": 3}', 14, '1', 1], ['{\u00a0"b": 2, "c": 3}', 7, '1', 1]]) {
    const t2 = t.slice(0, at) + ins + t.slice(at), g = editCompact0(parseLoose(t), t2, at, at), w = parseLoose(t2);
    assert.equal(w.errors.length, n, t2); if (g && g !== INVALID) assert.deepEqual(g.errors.map((e) => [e.offset, e.message]), w.errors.map((e) => [e.offset, e.message]), t2);
  }
});

test('a slip keeps what stands around it, and says what to write', () => {
  const val = (t) => { const c = parseLoose(t); return [c.nodes, c.errors.map((e) => e.message)]; };
  const has = (t, re, n) => { const [k, m] = val(t); assert.ok(m.some((x) => re.test(x)), `${t}: ${m.join(' | ')}`); if (n) assert.ok(k >= n, `${t}: ${k} nodes`); };
  has('{"channel": #general chat, "b": 2, "c": 3}', /write "#general chat"/, 6);
  has('{"at": 2026-12-27T10:30:00Z, "b": 1}', /write "2026-12-27T10:30:00Z"/, 4); has('{"u": https://example.com/a, "b": 1}', /write "https:\/\/example.com\/a"/, 4);
  has('{"p": C:\\temp, "b": 1}', /write "C:\\\\temp"/, 4);
  has('[{"id": 1}, {"id": 2], {"id": 3}, {"id": 4}]', /write "}"/, 13);
  assert.ok(!val('{"n": +007}')[1].some((m) => /write 007$/.test(m)));
  for (const t of ['{"a": ' + ':'.repeat(20000) + '1}', '{' + ','.repeat(100000) + '"a": 1}', '{"a": x' + ' '.repeat(50000) + 'y}']) { const t0 = performance.now(); val(t); assert.ok(performance.now() - t0 < 1500); }
});

test('a "#" comment with a comma keeps the value on the next line; a wrong closer keeps the lines after it', () => {
  const c = parseLoose('{"port": # the port, default 80\n 8080, "b": 2}'); assert.equal(c.count[0], 2); assert.match(c.errors[0].message, /^a comment/);
  const l = parseLoose('[{"k":[{"a":1]]}\n,{"k":[{"a":2}]}\n,{"k":[{"a":3}]}\n]'); assert.equal(l.count[0], 3);
  const says = (t, w) => { const m = parseLoose(t).errors.map((e) => e.message); assert.ok(m.length === 1 && m[0].endsWith(`write "${w}"`), `${t}: ${m.join(' | ')}`); };
  for (const w of ['localhost:8080', '127.0.0.1:8080', 'mailto:a@example.com', 'C:/temp', '16:9', '10:30 PM']) says(`{"a": ${w}, "b": 1}`, w);
  const p = parseLoose('{"p": C:\\temp // note\n, "b": 1}').errors.map((e) => e.message); assert.ok(p[0].endsWith('write "C:\\\\temp"') && /comment/.test(p[1]), p.join(' | '));
});

test('a "#" after a ":" with no value on a later line is a text, and the members after it stay', () => {
  assert.equal(parseLoose('{tag: # 1 in town, sales: 5, c: 6}').count[0], 3); assert.equal(parseLoose('{"tag": #general chat, full name: 2, "c": 3}').count[0], 3);
  const m = parseLoose('{"u": localhost:3000/api, "v": localhost:8080 // dev\n}').errors.map((e) => e.message); assert.match(m[0], /write "localhost:3000\/api"$/); assert.match(m[1], /write "localhost:8080"$/);
});
