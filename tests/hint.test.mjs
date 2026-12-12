// object hints (js/hint.js): which member names a collapsed object, the same
// from both trees' descriptors
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickHint } from '../js/hint.js';
import { parse } from '../js/json-parse.js';
import { parseCompact } from '../js/json-compact.js';
import { descC } from '../js/compact-query.js';
import { descOf } from '../js/tree-query.js';

const both = (text) => {
  const a = descOf(parse(text).root).hint, b = descC(parseCompact(text), 0).hint;
  assert.equal(a, b, `both trees: ${text}`);
  return a;
};

test('a naming key wins, in its order; else the first scalar; else none', () => {
  assert.equal(both('{"x": 1, "id": 7, "name": "item 7"}'), 'name: item 7');
  assert.equal(both('{"x": 1, "ID": 7}'), 'ID: 7');
  assert.equal(both('{"a": [1], "b": {"c": 1}, "n": 2.50, "s": "z"}'), 'n: 2.50');
  assert.equal(both('{"flag": true, "nothing": null}'), 'flag: true');
  assert.equal(both('{"a": [1], "b": {}}'), undefined);
  assert.equal(both('{}'), undefined);
  assert.equal(both('[1, 2]'), undefined);
  assert.equal(both('{"title": "' + 'x'.repeat(60) + '"}'), 'title: ' + 'x'.repeat(32) + '…');
});

test('only the first 16 members are read', () => {
  const m = Array.from({ length: 20 }, (_, i) => `"k${i}": [${i}]`);
  m.push('"name": "late"');
  assert.equal(both('{' + m.join(',') + '}'), undefined);
  assert.equal(pickHint([{ key: 'v', type: 'error', preview: 'invalid' }]), undefined);
});
