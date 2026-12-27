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
