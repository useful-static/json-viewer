// dropEmptyElements: the empty elements jsonrepair read as a new array
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropEmptyElements } from '../js/repair-worker.js';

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
