// firstEmptyElement: where an empty element is, which jsonrepair would read
// as a new array
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstEmptyElement } from '../js/repair-worker.js';

test('empty elements found', () => {
  assert.equal(firstEmptyElement('[1,2,3,,4]'), 7);
  assert.equal(firstEmptyElement('[,1]'), 1);
  assert.equal(firstEmptyElement('{,"a":1}'), 1);
  assert.equal(firstEmptyElement('[1 , ,\n 2]'), 5);
  assert.equal(firstEmptyElement('[.5,,1]'), 4);
});
test('strings and comments passed over', () => {
  assert.equal(firstEmptyElement('["a,,b", \'c,,d\']'), -1);
  assert.equal(firstEmptyElement('["a\\",,"]'), -1);
  assert.equal(firstEmptyElement('[1, // x,,\n 2]'), -1);
  assert.equal(firstEmptyElement('[1, /* ,, */ 2]'), -1);
});
test('quotes jsonrepair reads pass over their ,,', () => {
  assert.equal(firstEmptyElement('{"q": `a,,b`, "r": 1}'), -1);
  assert.equal(firstEmptyElement('[“a,,b”, 1, ]'), -1);
  assert.equal(firstEmptyElement('[‘a,,b’, 1]'), -1);
});
test('trailing commas are no empty element', () => {
  assert.equal(firstEmptyElement('{"a":[1,2,],"b":3,}'), -1);
});
