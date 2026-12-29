// the Problems list, in words for somebody who did not write the file: each slip as it comes in life, through the real parser
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { problemWords } from '../js/limits.js';

const said = (t) => parse(t).errors.sort((a, b) => a.offset - b.offset).map((e) => problemWords(e.message, t, e.offset));
test('what is said', () => {
  for (const [t, ...want] of [
    ['{"a": [1, 2', /^the text ends before the "}" that closes this "{" — a file cut short/, /^the text ends before the "]" that closes this "\["/],
    ['["ab', /before the "]"/, /^the text ends inside this string/],
    ['{"a": 1}\n{"b": 2}', /^the JSON has ended before this: .* two files in one$/],
    ['{"a": 1}}', /^one "}" too many/], ['[1]]', /^one "]" too many/],
    ['Dear Ann,\nhello', /^unexpected character "D"/, /^nor is what follows JSON$/],
    ['<note>x</note>', /^unexpected character "<"/, /^nor is/],
    ['5 6', /^the JSON has ended/], ['"a": 1, "b": 2', /^the "\{" before this key is missing/],
    ['{"a": "x"\n "b": 1}', /^a comma is missing before this: expected ","/], ['[{"a":1}\n{"a":2}]', /^a comma is missing before this/],
    ['{"a": "x\ny",\n "b": 1}', /a raw newline is not allowed/, /^expected "," or "}" after object value$/], // (no comma missing there)
    ['{"a": "x\u201d,\n"b": 1}', /ends in a curly quote \u201d/], ['{"a": "x,\n"b": 1}', /a raw newline is not allowed/],
    ['{"a": "x\ty"}', /^a tab inside a string: JSON writes it \\t$/], ['{"a": "x\u0001y"}', /^raw control character/],
    ['{"age": 41,5, "b": 1}', /^a comma inside a number/, /after the comma inside the number/], ['{"a": 1, 5: 2}', /^unquoted key "5"/],
    ['{"city: "Rome", "b": 1}', /^the key before this has no closing quote: write "city":$/],
    ['{"a" 1}', /^expected ":" after object key$/],
  ]) { const s = said(t); want.forEach((w, i) => assert.match(s[i] || '', w, JSON.stringify([t, s]))); }
});
test('without the text, and what it has no words for: the message as it is', () => {
  for (const m of ['expected "," or "}" after object value', 'expected ":" after object key', 'unquoted key "5": object key must be a double-quoted string', 'trailing comma in object', 'duplicate key "a"', '']) assert.equal(problemWords(m), m);
});
test("YAML's", () => {
  assert.match(problemWords('Map keys must be unique'), /^this key stands twice/);
  assert.equal(problemWords('Missing closing "quote: this string runs on to line 4'), 'a quote " is opened here and never closed: this string runs on to line 4');
  assert.match(problemWords('Unexpected block-seq-ind on same line with key'), /^a "- " item where/);
});
test('in time as the text is long', () => {
  const t = `{"a":1 "${' '.repeat(3e6)}`, a = Date.now();
  for (let i = 0; i < 200; i++) for (const m of ['expected "," or "}" after object value', 'expected ":" after object key', 'unexpected trailing content after the top-level value']) problemWords(m, t, 7 + i);
  assert.ok(Date.now() - a < 2000);
});
