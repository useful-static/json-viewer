import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapCaret, mapRepaired, mapRepairedRange, insideEscape, placeAfter, grownBy } from '../js/caret-map.js';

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

test('mapRepairedRange: a value picked whole is that value, all of it, when documents are made one array', () => {
  const pick = (o, v, n, k = 0) => { let i = -1; while (k-- >= 0) i = o.indexOf(v, i + 1); return n.slice(...mapRepairedRange(o, n, i, i + v.length)); };
  assert.equal(pick('[1, 2]\n[3, 4]\n', '1', '[\n[1, 2],\n[3, 4]\n\n]'), '1');
  assert.equal(pick('[{"id": 1}][{"id": 2}]', '{"id": 1}', '[\n[{"id": 1}],\n[{"id": 2}]\n]'), '{"id": 1}');
  assert.equal(pick('[[1, 2], [3]][5]', '[1, 2]', '[\n[[1, 2], [3]],\n[5]\n]'), '[1, 2]');
  assert.equal(pick('[[1, 2,], [3]][5]', '[1, 2,]', '[\n[[1, 2], [3]],\n[5]\n]'), '[1, 2]');
  assert.equal(pick('["a]"][5]', '"a]"', '[\n["a]"],\n[5]\n]'), '"a]"');
  assert.equal(pick('[[], 2][5]', '[]', '[\n[[], 2],\n[5]\n]'), '[]');
  assert.equal(pick('[plain][5]', 'plain', '[\n["plain"],\n[5]\n]'), '"plain"');
});

test('mapRepairedRange: comments and apostrophes hold no brackets; escaped JSON in linear time', () => {
  const o = '[{"k": 1, /* [ */ "l": 2}, 3]\n[4]', n = '[\n[{"k": 1,  "l": 2}, 3],\n[4]\n]', v = '{"k": 1, /* [ */ "l": 2}', i = o.indexOf(v);
  assert.equal(n.slice(...mapRepairedRange(o, n, i, i + v.length)), '{"k": 1,  "l": 2}');
  const o2 = "[[2, // it's ]\n 1]][5]", v2 = "[2, // it's ]\n 1]";
  assert.equal('[\n[[2, \n 1]],\n[5]\n]'.slice(...mapRepairedRange(o2, '[\n[[2, \n 1]],\n[5]\n]', 1, 1 + v2.length)), '[2, \n 1]');
  const e = '{' + Array.from({ length: 40000 }, (_, k) => `\\"k${k}\\":\\"v\\"`).join(',') + '}', t0 = process.cpuUsage().user;
  mapRepairedRange(e, e.replace(/\\/g, ''), 0, e.length);
  assert.ok(process.cpuUsage().user - t0 < 2e6);
});

test('mapRepairedRange: #, // and /* in a plain value are no comment', () => {
  for (const [v, fixed] of [['{c: #fff}', '{"c": "#fff"}'], ['{"c": #fff, "d": [1]}', '{"c": "#fff", "d": [1]}'], ['{p: a/*.js, q: [2]}', '{"p": "a/*.js", "q": [2]}']]) {
    const n = `[\n${fixed},\n{"z": 2}\n]`;
    assert.equal(n.slice(...mapRepairedRange(v + '\n{"z": 2}', n, 0, v.length)), fixed);
  }
});

test('mapCaret: an escape and the character Format writes for it are one', () => {
  assert.equal(go('{"u":"a\\/b","k":12|}', '{\n  "u": "a/b",\n  "k": 12\n}'), '{\n  "u": "a/b",\n  "k": 12|\n}');
  assert.equal(go('["\\u00e9\\u000A\\u005c\\ud83d\\ude00\\u0020x|y"]', '["é\\n\\\\😀 xy"]'), '["é\\n\\\\😀 x|y"]');
  assert.equal(go('["\\u00|e9x"]', '["éx"]'), '["é|x"]');
  assert.equal(go('a: C:\\new\\q|z', 'a: C:\\new\\qz'), 'a: C:\\new\\q|z');
  assert.equal(mapCaret('["\\n"]', '["x"]', 4), null);
});

test('insideEscape, and a caret just after an escaped space', () => {
  for (const [a, b, n] of [['"x\\', 'u000a"', 1], ['"x\\u00', '1B"', 4], ['"x\\n', '"', 0], ['"x\\\\', 'n"', 0], ['"x\\\\\\', 'n"', 1], ['ab', 'c', 0], ['"\\u000a', 'x', 0]]) assert.equal(insideEscape(a, b), n, a);
  assert.equal(go('["\\u0020|"]', '[" "]'), '[" |"]');
  assert.equal(go('["a \\u0020|b"]', '["a  b"]'), '["a  |b"]');
});

test('a value\'s place after changes typed since it was read', () => {
  const T = '{"a": 1, "b": 345, "c": 6}', s = T.indexOf('345'), e = s + 3;
  const after = (...ch) => { let o = '', i = 0; for (const [f, t, x] of ch) { o += T.slice(i, f) + x; i = t; } o += T.slice(i); const [a, b] = placeAfter(ch, s, e); return o.slice(a, b); };
  assert.equal(after(), '345');
  assert.equal(after([1, 1, '"n": 5, ']), '345');
  assert.equal(after([1, 9, '']), '345');
  assert.equal(after([6, 7, '100'], [s + 1, s + 2, '99'], [e + 7, e + 8, '']), '3995');
  assert.equal(after([s, s, '12']), '12345');
  assert.equal(after([s, s, '7, ']), '345');
  assert.equal(after([e, e, '6']), '3456');
  assert.equal(after([e, e, ', "d": 1']), '345');
  assert.equal(after([s, e, '9']), '9');
  assert.equal(after([s, e, '']), '');
  assert.equal(after([s - 5, e + 2, '']), '');
  assert.equal(after([e, e + 8, '']), '345');
  assert.equal(after([e, e, '6, "n": 1']), '3456');
  assert.equal(after([s, s, '7, 1']), '1345');
  // how sure: untouched, touched, written over, deleted
  const how = (...ch) => placeAfter(ch, s, e)[2];
  assert.deepEqual([how([1, 1, 'x']), how([e + 1, e + 2, '']), how([s, s, '1']), how([s, s, '7, ']), how([s + 1, s + 1, ',']), how([s, e, '9']), how([0, T.length, T]), how([s, e + 2, '9']), how([s, e, '']), how([s - 5, e + 2, ''])], [0, 0, 1, 0, 1, 1, 2, 2, 3, 3]);
});

test('a node grown by the edits alone, or over text that was there', () => {
  const grown = (T, edits, a, b, s, e) => { for (const c of edits) { let o = '', i = 0; for (const [f, t, x] of c) { o += T.slice(i, f) + x; i = t; } T = o + T.slice(i); } return grownBy(edits, T, a, b, s, e); };
  const Y = 'l:\n  - 11\n  - 22\nz: 3\n'; // "- 5" and its line typed first in l, at once or a key at a time
  assert.equal(grown(Y, [[[2, 2, '\n  - 5']]], 11, 22, 5, 22), true);
  assert.equal(grown(Y, [[[2, 2, '\n  ']], [[5, 5, '-']], [[6, 6, ' 5']]], 11, 22, 5, 22), true);
  assert.equal(grown(Y, [], 5, 16, 5, 16), true);
  const J = '{"a": "box", "b": 7}'; // the quote after box taken out, a comment left open: 7 picked
  assert.equal(grown(J, [[[10, 11, '']]], 17, 18, 6, 19), false);
  assert.equal(grown(J, [[[12, 12, ' /*']]], 21, 22, 0, 23), false);
  assert.equal(grown(J, [[[18, 19, '[1, 2]']]], 18, 18, 18, 24), true); // written over
  assert.equal(grown('a: 1\n---\nb: 2\n', [[[5, 9, '']]], 5, 9, 0, 9), false); // two documents made one
  // put in, then changed within, before and over its end
  assert.equal(grown('[1]', [[[1, 1, '22, 33, ']], [[0, 0, ' '], [3, 4, 'x'], [8, 9, '9 ']]], 11, 12, 2, 12), true);
});
