import { test } from 'node:test';
import assert from 'node:assert/strict';
import { valueEnd, separatorAt } from '../js/jsonl-lines.js';

test('valueEnd: before a comment after the value, not one in a string', () => {
  assert.equal(valueEnd('{"a":1} // one'), 7);
  assert.equal(valueEnd('{"a":1} /* one */'), 7);
  assert.equal(valueEnd('{"u":"http://x"}'), 16);
  assert.equal(valueEnd('{"u":"a\\"//b"}'), 14);
});

test('separatorAt: the comma after the value, before a comment after it', () => {
  assert.equal(separatorAt('{"a":1},'), 7);
  assert.equal(separatorAt('{"a":1},  '), 7);
  assert.equal(separatorAt('{"a":1}, // one'), 7);
  assert.equal(separatorAt('{"a":1} // one,'), -1);
  assert.equal(separatorAt('{"a":1}'), -1);
  assert.equal(separatorAt('{"u":"x,//y"},'), 13);
});
