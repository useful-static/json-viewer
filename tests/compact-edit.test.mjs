// An edit re-parses only the container around it (editCompact): its tree must
// equal a full parseCompact of the new text in every field -- arrays, line
// starts, node count, depth, duplicate keys and their order. When the full
// text does not parse it must answer null or INVALID, and INVALID only then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCompact, editCompact, BAIL, INVALID } from '../js/json-compact.js';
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
  let spliced = 0, declined = 0, invalid = 0, renested = 0;
  for (const [name, src] of docs) {
    let c = parseCompact(src);
    for (let step = 0; step < 60; step++) {
      const [from, to, ins] = edits(c, rnd);
      const text = c.text.slice(0, from) + ins + c.text.slice(to);
      const want = full(text);
      const got = editCompact(c, text, from, to);
      const where = `${name} step ${step} [${from},${to}) <- ${JSON.stringify(ins)}`;      if (got === INVALID) { assert.equal(want, null, `${where}: INVALID, but the text parses`); invalid++; }
      else if (got) { assert.deepEqual(got, want, where); spliced++; }
      else declined++;
      if (!want) assert.ok(got === null || got === INVALID, where);
      if (got === null && want) renested++; // declined, and only the full parse could tell it parses
      if (want) c = want; // the chain continues from the new text when it parses
    }
  }
  // the splice must actually carry most valid edits, not decline them all
  const tally = `spliced ${spliced}, INVALID ${invalid}, declined ${declined} (of which the text parsed: ${renested})`;
  t.diagnostic(tally);
  // each path must actually carry its share, not decline them all
  assert.ok(spliced > 150 && invalid > 150 && renested > 0, tally);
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
