// a single-quoted key or value (Python, JavaScript text) read whole, the same by both parsers
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, quotedKeyEnd, quotedValueEnd, unquoteKey } from '../js/json-parse.js';
import { parseLoose } from '../js/json-compact.js';

const msgs = (r) => r.errors.map((e) => e.message), raw = String.raw;
test("a single-quoted key goes to its closing quote, an escaped one in it not that", () => {
  assert.equal(quotedKeyEnd("{'http://x': 1}", 1), 11);
  assert.equal(quotedKeyEnd(raw`{'don\'t' : 1}`, 1), 9);
  assert.equal(quotedKeyEnd("{'a: 1, 'b': 2}", 1), 0); // (never closed before a ":")
  assert.equal(unquoteKey(raw`'don\'t'`), "don't");
});
test('a key never closed in 9 MB on one line is looked through (a pattern was past the stack)', () => {
  assert.equal(quotedKeyEnd("{'a: 1, " + '"b": 2, '.repeat(1100000) + '"c": 3}', 1), 0);
});
test('a backslash and a quote before a comma end the text only where it would not close after them', () => {
  // [the text after its opening quote, what is read of it]
  for (const [t, own] of [
    [raw`C:\', 'q': 1}`, raw`C:\ `.trim()], [raw`C:\', 'D:\']`, raw`C:\ `.trim()], [raw`C:\'}`, raw`C:\ `.trim()], [raw`C:\', "q": 1}`, raw`C:\ `.trim()],
    [raw`he said \'hi\', then left', 'b': 1}`, raw`he said \'hi\', then left`], [raw`don\'t', 1]`, raw`don\'t`], [raw`a\', b';`, raw`a\', b`], [raw`C:\', ';x']`, raw`C:\ `.trim()], [raw`C:\\', 1]`, raw`C:\\`], [raw`[\'a\', \'b\']'}`, raw`[\'a\', \'b\']`],
  ]) assert.equal(t.slice(0, quotedValueEnd(t, 0)), own, t);
});
test('one problem for each single-quoted string, none for what is in it', () => {
  for (const [t, n] of [["{'http://x': 1, 'b': 2}", 2], ["{'a,b': 1}", 1], ["{'a{': 'x'}", 2], [raw`{"a": 'don\'t', "b": 1}`, 1], [raw`{'p': 'C:\', 'q': 1}`, 3], [raw`['C:\', 'D:\']`, 2]]) {
    assert.equal(msgs(parse(t)).length, n, t);
    assert.deepEqual(msgs(parseLoose(t)), msgs(parse(t)), t);
  }
});
