import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapCaret, mapRepaired, mapRepairedRange } from '../js/caret-map.js';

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

test('mapRepaired: a caret keeps its place through what a Repair changes', () => {
  const at = (s) => { const i = s.indexOf('|'); return [s.replace('|', ''), i]; };
  for (const [a, b] of [
    ['{a|b: 1}', '{"a|b": 1}'], ["{'a': 'x|y'}", '{"a": "x|y"}'], ['{"a": pla|in}', '{"a": "pla|in"}'], ['[1, 2,|]', '[1, 2|]'], ['[1, 2|', '[1, 2|]'],
    ['{"a": 1, // no|te\n "b": 2}', '{"a": 1, |\n "b": 2}'], ['{"a": 1, /* n */ "b|": 2}', '{"a": 1,  "b|": 2}'], ['[True, None, 1|2]', '[true, null, 1|2]'], ['[undefined, 1|2]', '[null, 1|2]'],
    ['{"a": 1 "b": |2}', '{"a": 1, "b": |2}'], ['cb({"a": |1})', '{"a": |1}'], ['["a" + "b", 1|2]', '["ab", 1|2]'], ['["a\nb", 1|2]', '["a\\nb", 1|2]'], ['```json\n[1|2]\n```', '[1|2]'], ['{\n|a: 1\n}', '{\n|"a": 1\n}'],
    ['{"c": #fff, "n": "b|ox"}', '{"c": "#fff", "n": "b|ox"}'], ['[1|1][22]', '[[1|1],[22]]'], ['[1|1][22][33,44]', '[\n[1|1],\n[22],\n[33,44]\n]'], ['{"p": "a\\|qy"}', '{"p": "a\\\\|qy"}'], ['{"n": NumberLong(9|9)}', '{"n": 9|9}'], ['x'.repeat(100) + '({"a": 2|2});', '{"a": 2|2}'],
  ]) { const [o, i] = at(a), [n, j] = at(b); assert.equal(mapRepaired(o, n, i), j, a); }
  const o = '{"a": plain, "b": 1}', n = '{"a": "plain", "b": 1}';
  assert.equal(n.slice(...mapRepairedRange(o, n, 6, 11)), '"plain"');
  assert.equal(mapRepaired('ab'.repeat(200), '[;'.repeat(200), 300), null);
});
