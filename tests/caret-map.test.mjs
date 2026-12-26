import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapCaret } from '../js/caret-map.js';

const go = (a, b) => { const at = a.indexOf('|'), i = mapCaret(a.replace('|', ''), b, at); return i === null ? null : b.slice(0, i) + '|' + b.slice(i); };

test('mapCaret: a caret keeps its place in a token, before one and after one, through Format and Minify', () => {
  const pretty = '{\n  "a": "x  y",\n  "b": [\n    1,\n    22\n  ]\n}', mini = '{"a":"x  y","b":[1,22]}';
  for (const [p, m] of [
    ['{\n  "a": "x | y",\n  "b": [\n    1,\n    22\n  ]\n}', '{"a":"x | y","b":[1,22]}'],
    ['{\n  "a": "x |', null],
    ['{\n  |"a": "x  y",\n  "b": [\n    1,\n    22\n  ]\n}', '{|"a":"x  y","b":[1,22]}'],
    ['{\n  "a": |"x  y",\n  "b": [\n    1,\n    22\n  ]\n}', '{"a":|"x  y","b":[1,22]}'],
    ['{\n  "a": "x  y",\n  "b": [\n    1,\n    2|2\n  ]\n}', '{"a":"x  y","b":[1,2|2]}'],
    ['{\n  "a": "x  y",\n  "b": [\n    1|,\n    22\n  ]\n}', '{"a":"x  y","b":[1|,22]}'],
    ['{\n  "a": "x  y",\n  "b": [\n    1,\n    22|\n  ]\n}', '{"a":"x  y","b":[1,22|]}'],
    ['{\n  "a": "x  y",\n  "b": [\n    1,\n    22\n  ]\n}|', '{"a":"x  y","b":[1,22]}|'],
  ]) { if (m === null) continue; assert.equal(go(p, mini), m, p); assert.equal(go(m, pretty), p, m); }
  assert.equal(mapCaret('ab', 'cb', 1), null);
  assert.equal(mapCaret('ab', 'cb', 0), 0);
});

test('mapCaret: every place of a text gives a place with the same characters before it', () => {
  const v = { 'k 1': [1, ' a b ', { z: null }, [], {}], n: 'q\\"  r' }, a = JSON.stringify(v, null, 2), b = JSON.stringify(v), bare = (s) => s.replace(/\s/g, '');
  for (const [x, y] of [[a, b], [b, a]]) for (let at = 0; at <= x.length; at++) assert.equal(bare(y.slice(0, mapCaret(x, y, at))), bare(x.slice(0, at)), `${at}`);
});
