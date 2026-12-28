// Repair: one bracket at fault where only one place can take it, by the text's own shape or by its indentation
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearJson } from '../js/near-json.js';
import { byIndent } from '../js/near-indent.js';
import { repairLines, linesSaid } from '../js/repair-lines.js';

const near = (s) => { const r = nearJson(s); return r && JSON.parse(r.text); };
test('a bracket left out or too many, on one line', () => {
  for (const [s, want, said] of [
    ['{"t":"x","y"],"b":2}', { t: ['x', 'y'], b: 2 }, /opening \[ left out put in at line 1/],
    ['{"t":["x","y","b":2}', { t: ['x', 'y'], b: 2 }, /closing \] left out/],
    ['{"t":["x"],"y"],"b":2}', { t: ['x', 'y'], b: 2 }, /closing \] too many/],
    ['[{"a":1},"a":2},{"a":3}]', [{ a: 1 }, { a: 2 }, { a: 3 }], /opening \{ left out/],
    ['{"d":"w":1,"h":2},"b":3}', { d: { w: 1, h: 2 }, b: 3 }, /opening \{ left out/],
    ['{"n":1{,"b":"x"[,"c":3}', null], ['{"n":"x"{,"b":2}', { n: 'x', b: 2 }, /opening \{ too many/],
    ['{"t":["x","y"[],"b":2}', { t: ['x', 'y'], b: 2 }, /opening \[ too many/],
    ['[1 []]', [1, []]],
  ]) { assert.deepEqual(near(s), want, s); if (said) assert.match(nearJson(s).did.join(), said, s); }
});
test('two readings: not chosen', () => {
  for (const s of ['{"a":"x"],"b":1}', '[{"a":1},"b":2},{"a":3}]', '[{"a":1,"b":{"c":1},{"a":2}]']) assert.equal(near(s), null, s);
});
test('by the indentation: each bracket of an indented text left out', () => {
  const v = { a: { b: 1, c: 'x' }, l: [1, [2, 3], { q: null }], m: [{ i: 1, j: 2 }, { i: 3, j: 4 }], z: 'end' };
  for (const nl of ['\n', '\r\n']) {
    const t = JSON.stringify(v, null, 2).replace(/\n/g, nl);
    for (let i = 1; i < t.length - 1; i++) if ('[]{}'.includes(t[i])) { const r = nearJson(t.slice(0, i) + t.slice(i + 1)); assert.ok(r, `${i} ${t[i]}`); assert.deepEqual(JSON.parse(r.text), v, `${i} ${t[i]}`); assert.equal(r.cut, false); }
  }
  assert.deepEqual(near('{\n  "a": {\n    "b": 1,\n    "c": 2\n  "d": 3\n}'), { a: { b: 1, c: 2 }, d: 3 }); // (its line deleted whole)
  assert.equal(byIndent('{\n"a": 1\n"b": 2\n}'), null);
  assert.equal(byIndent('[\n  {\n    "a": 1\n  }'), null); // (cut off: nearJson's)
});
test('a line set too far in or out beside a bracket at fault: that line opens and closes nothing', () => {
  assert.deepEqual(near('[\n  1,\n    2,\n  3\n}'), [1, 2, 3]);
  assert.deepEqual(near('{\n  "a": {\n    "x": 1,\n  "b": 2\n  },\n  "c": 3\n]'), { a: { x: 1, b: 2 }, c: 3 });
  assert.deepEqual(near('{\n  "a": [\n    "k": 1\n  },\n  "b": 2\n}'), { a: { k: 1 }, b: 2 }); // (a { typed as [)
});
test('a } too many inside a row; [1[}]', () => {
  for (const [s, want] of [['[{"id":}5,"n":2}]', [{ id: 5, n: 2 }]], ['[{"id":1,}"n":2}]', [{ id: 1, n: 2 }]], ['[{}"id":1}]', [{ id: 1 }]], ['[{"id":1}"n":2}]', null], ['[1[}]', [1, []]]]) assert.deepEqual(near(s), want, s);
});
test('JSON Lines: commas between lines, a value over several lines, a row without its {', () => {
  const one = () => ({ error: 'no' }), split = () => null, go = (t) => repairLines(t, one, split);
  const r = go('[{"a":1}\n{"a":2},\n{"a":3}\n]'); assert.deepEqual(JSON.parse(r.text), [{ a: 1 }, { a: 2 }, { a: 3 }]); assert.match(linesSaid(r.lines), /a comma missing between lines put in/);
  assert.doesNotMatch(linesSaid(repairLines('[\n{"a":1},\n// a note\n{"a":2}\n]', one, split).lines), /comma/);
  const kept = (s) => JSON.stringify(s).slice(0, -1);
  assert.deepEqual(JSON.parse(go(`[{"a":1},\n${kept('{"a":2,')}\n,"b":[1],,\n${kept('"c":3}')}\n,{"a":4}\n]`).text), [{ a: 1 }, { a: 2, b: [1], c: 3 }, { a: 4 }]);
  assert.deepEqual(JSON.parse(go(`[{"a":1},\n${kept('"a":2}')}\n,{"a":3}\n]`).text), [{ a: 1 }, { a: 2 }, { a: 3 }]);
});
