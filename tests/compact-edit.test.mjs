// An edit re-parses only the container around it (editCompact): its tree must
// equal a full parseCompact of the new text in every field -- arrays, line
// starts, node count, depth, duplicate keys and their order. When the full
// text does not parse it must answer null or INVALID, and INVALID only then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCompact, parseLoose, editCompact, BAIL, INVALID } from '../js/json-compact.js';
import { formatC } from '../js/compact-query.js';
import { generatedDoc, fixtures, scalars } from './sample-docs.mjs';

const full = (t) => { try { return parseCompact(t); } catch (e) { if (e === BAIL) return null; throw e; } };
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

test('editCompact equals a full parse after each of a chain of random edits', (t) => {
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
      const text = c.text.slice(0, from) + ins + c.text.slice(to);
      const want = full(text);
      const got = editCompact(c, text, from, to);
      const where = `${name} step ${step} [${from},${to}) <- ${JSON.stringify(ins)}`;
      if (got === INVALID) { assert.equal(want, null, `${where}: INVALID, but the text parses`); invalid++; }
      else if (got && got.errors) { assert.equal(want, null, `${where}: errors, but the text parses`); assert.deepEqual(got, parseLoose(text), where); broke++; }
      else if (got) { assert.deepEqual(got, want, where); spliced++; }
      else declined++;
      if (got === null && want) renested++; // declined, and only the full parse could tell it parses
      // the chain continues from the new text when it parses, or from the
      // spliced tree with errors (the splice consumed c)
      if (want) c = want; else if (got && got !== INVALID) c = got;
    }
  }
  const tally = `spliced ${spliced}, spliced with new errors ${broke}, INVALID ${invalid}, declined ${declined} (of which the text parsed: ${renested})`;
  t.diagnostic(tally);
  // each path must actually carry its share, not decline them all
  assert.ok(spliced > 150 && broke > 100 && invalid > 0 && renested > 0, tally);
});

// A tree WITH syntax errors (parseLoose) splices too: the result must equal
// the whole text's tree -- parseCompact's when it parses, else parseLoose's,
// errors, their raising positions and the recovered values included.
test('editCompact on a tree with errors equals a full parse after each of a chain of random edits', (t) => {
  let seed = 23;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % k; };
  const treeOf = (s) => full(s) || parseLoose(s);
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
      const text = c.text.slice(0, from) + ins + c.text.slice(to);
      const want = treeOf(text);
      if (!want) continue; // an empty text has no tree
      const wasLoose = !!c.errors;
      const got = editCompact(c, text, from, to);
      const where = `${name} step ${step} [${from},${to}) <- ${JSON.stringify(ins)}`;
      if (got === INVALID) { assert.ok(want.errors, `${where}: INVALID, but the text parses`); invalid++; }
      else if (got) {
        assert.deepEqual(got, want, where);
        spliced++;
        if (wasLoose) { looseSpliced++; if (!got.errors) fixed++; }
      }
      c = want;
    }
  }
  const tally = `${started} broken documents; spliced ${spliced} (into a tree with errors ${looseSpliced}, of which left none ${fixed}), INVALID ${invalid}`;
  t.diagnostic(tally);
  // (a chain that repairs its document goes on splicing into a valid tree)
  assert.ok(started >= 6 && looseSpliced > 60 && fixed > 0 && invalid > 50, tally);
});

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

test('editCompact: depth falls when the deepest value is replaced', () => {
  const src = '{"a": [[[[1]]]], "b": [2]}';
  const c = parseCompact(src);
  const at = src.indexOf('[[[[1]]]]');
  const text = src.slice(0, at) + '0' + src.slice(at + 9);
  const got = editCompact(c, text, at, at + 9);
  assert.deepEqual(got, parseCompact(text));
  assert.equal(got.depth, 2); // was 5; now the 2 inside "b"
});
