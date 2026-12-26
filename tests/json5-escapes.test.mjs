// Repair's reading of JSON5's own escapes (js/repair-worker.js jsonishFixes)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonishFixes } from '../js/repair-worker.js';
import { jsonrepair } from '../vendor/jsonrepair.mjs';
const fix = (t) => JSON.parse(jsonrepair(jsonishFixes(t, true).text));

test('a single-quoted string: hex, vertical tab and NUL are the characters meant', () => {
  assert.deepEqual(fix("{a: '\\x41\\v\\0'}"), { a: 'A\v\0' });
  assert.deepEqual(fix("{'k\\x41': 'it\\'s \\x4a'}"), { kA: "it's J" });
  assert.deepEqual(fix("['\\\\x41', '\\n', '\\u0041']"), ['\\x41', '\n', 'A']);
});
test('a line continued is one line, in either kind of string', () => {
  assert.deepEqual(fix("{a: 'x\\\ny'}"), { a: 'xy' });
  assert.deepEqual(fix('{"a": "x\\\r\ny\\\nz", "b": 1}'), { a: 'xyz', b: 1 });
});
test('left as they are: a \\x with no hex, a digit after \\0, an apostrophe in text', () => {
  for (const t of ["['\\x4g']", "['\\01']", "{a: don't \\x41 won't}", '{"a": "C:\\\n "b": 1}']) assert.equal(jsonishFixes(t, true).text, t);
});
test('"…" keeps a \\x as it is written, doubled', () => {
  assert.equal(jsonishFixes('["\\x41"]').text, '["\\\\x41"]');
});
test('many continued lines take no long time', () => {
  const t = '["' + 'x\\\n'.repeat(20000) + '"]', t0 = Date.now();
  assert.equal(JSON.parse(jsonishFixes(t).text)[0].length, 20000);
  assert.ok(Date.now() - t0 < 4000);
});
