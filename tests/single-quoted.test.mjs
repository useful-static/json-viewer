// a single-quoted key or value (Python, JavaScript text) read whole, the same by both parsers
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, quotedKeyEnd, unquoteKey } from '../js/json-parse.js';
import { parseLoose } from '../js/json-compact.js';

const msgs = (r) => r.errors.map((e) => e.message);
test("a single-quoted key goes to its closing quote, a \\' in it not one", () => {
  assert.equal(quotedKeyEnd("{'http://x': 1}", 1), 11);
  assert.equal(quotedKeyEnd("{'don\\'t' : 1}", 1), 9);
  assert.equal(quotedKeyEnd("{'a: 1, 'b': 2}", 1), 0); // (never closed before a ":")
  assert.equal(unquoteKey("'don\\'t'"), "don't");
});
test('one problem for each single-quoted string, none for what is in it', () => {
  for (const [t, n] of [["{'http://x': 1, 'b': 2}", 2], ["{'a,b': 1}", 1], ["{'a{': 'x'}", 2], ["{\"a\": 'don\\'t', \"b\": 1}", 1]]) {
    assert.equal(msgs(parse(t)).length, n, t);
    assert.deepEqual(msgs(parseLoose(t)), msgs(parse(t)), t);
  }
});
