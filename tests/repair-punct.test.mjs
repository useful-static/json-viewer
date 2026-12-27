// Punctuation of another keyboard between the values (js/repair-worker.js plainPunct)
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.self ??= globalThis;
const { plainPunct } = await import('../js/repair-worker.js');

test('plainPunct: full-width, Arabic and French marks between values are JSON\'s own', () => {
  for (const [s, o] of [['["a"、"b"、"c"]', '["a","b","c"]'], ['[1، 2، 3]', '[1, 2, 3]'], ['{"a": 1，"b": 2}', '{"a": 1,"b": 2}'], ['｛"k"："v"｝', '{"k":"v"}'], ['{«nom»: «Dupré»}', '{"nom": "Dupré"}'], ['{"a": 1\u200e}', '{"a": 1 }']]) assert.equal(plainPunct(s).text, o, s);
});
test('plainPunct: inside a text, quoted or not, nothing changes', () => {
  for (const s of ['{"a": "你好，世界：、"}', '{a: 你好，世界}', '{"a": "1، 2", "b": "«x»"}', "{'a': 'x，y'}", '{"a": 1}']) { const r = plainPunct(s); assert.equal(r ? r.text : s, s); }
});

test('plainPunct: a text over lines, a stray quote or a comment keeps its marks', () => {
  for (const s of ['{msg: `你好,\n名字：小明, 年龄：5`, n: 1,}', "{a: 'it's here, 1، 2، 3', b: 1}", '{a: 1, # the 5" one\n b: "x, 1، 2"}']) { const r = plainPunct(s); assert.equal(r ? r.text : s, s); }
  assert.equal(plainPunct("{'a': True， 'b'：None}").text, "{'a': True, 'b':None}");
  const t = performance.now(); plainPunct('{n: `' + 'ab، '.repeat(1e5) + '`}'); plainPunct('«,'.repeat(1e5)); assert.ok(performance.now() - t < 1500);
});

test('plainPunct: a template after a wide comma is one text', () => { assert.equal(plainPunct('[1， `［1，2］`]').text, '[1, `［1，2］`]'); });
