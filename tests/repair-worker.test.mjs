// dropEmptyElements: the empty elements jsonrepair read as a new array
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropEmptyElements, repairWith } from '../js/repair-worker.js';
import { jsonrepair } from '../vendor/jsonrepair.mjs';

test('empty array elements dropped', () => {
  assert.equal(dropEmptyElements('[1,2,3,,4]'), '[1,2,3,4]');
  assert.equal(dropEmptyElements('[,1]'), '[1]');
  assert.equal(dropEmptyElements('[1,,,2]'), '[1,2]');
  assert.equal(dropEmptyElements('{,"a":1,,"b":2}'), '{"a":1,"b":2}');
  assert.equal(dropEmptyElements('[1 , ,\n 2]'), '[1 , \n 2]');
});
test('strings and comments kept as they are', () => {
  assert.equal(dropEmptyElements('["a,,b", \'c,,d\']'), '["a,,b", \'c,,d\']');
  assert.equal(dropEmptyElements('["a\\",,"]'), '["a\\",,"]');
  assert.equal(dropEmptyElements('[1, // x,,\n 2]'), '[1, // x,,\n 2]');
  assert.equal(dropEmptyElements('[1, /* ,, */ 2]'), '[1, /* ,, */ 2]');
});
test('nothing to drop: the same text', () => {
  const t = '{"a":[1,2,],"b":3,}';
  assert.equal(dropEmptyElements(t), t);
});
test('a ,, in a string jsonrepair reads (curly quotes, backticks, unclosed) is kept', () => {
  for (const t of ['[\u201ca,,b\u201d, 1]', '{"q": `a,,b`}', '{"a": "x, "b": "p,,q"}']) {
    const r = repairWith(jsonrepair, t);
    assert.equal(r.text, jsonrepair(t), t);
    assert.equal(r.droppedEmpty, false, t);
  }
});
test('[1,2,3,,4] repaired without the empty element', () => {
  assert.deepEqual(repairWith(jsonrepair, '[1,2,3,,4]'), { text: '[1,2,3,4]', droppedEmpty: true });
});
