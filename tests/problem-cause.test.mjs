// the first problem's words name the slip that was made, not another
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { problemWords, notJson } from '../js/limits.js';

const said = (t) => parse(t).errors.sort((a, b) => a.offset - b.offset).map((e) => problemWords(e.message, t, e.offset));
test('the cause', () => {
  for (const [t, ...want] of [
    ['{"a": [1, 2 "b": 3}', /^a "key": value stands here inside a list/], ['{\n"a": [\n1,\n2\n"b": 3}', /a "\]" is missing before it/],
    ['["a" "b"]', /^a comma is missing before this/], ['[1\n"b", 2]', /^a comma is missing before this/],
    ['{"a": 1},\n{"b": 2}', /^the JSON has ended before this comma: a list needs a "\["/], ['"a", "b"', /^the JSON has ended before this comma/],
    ['{"a": 1} "b": 2}', /^the JSON has ended before this key/], ['{"a": 1}\n{"b": 2}', /two files in one$/],
    ['{"a": 1}]', /^one "]" too many, or its "\[" is missing above/],
    ['"a": 1}', /^the "\{" before this key is missing$/], ['"a": 1\n}\n', /is missing$/], ['"a": 1, "b": 2', /\(and the "}" at the end\)$/],
    ['{{"a": 1}', /^one "\{" too many/], ['{\n {\n "a": 1}', /^one "\{" too many/], ['{"a": {"b": 1}', /^the text ends before the "}"/], ['[[1]', /^the text ends before the "]"/],
    ['{"a": "x}', /a "\}" left out, or a quote above/], ['{"a": [1, 2', /a file cut short/],
    ['x{"a": 1}', /^unexpected character "x"/, /^the JSON should begin here/], ['({"a": 1})', /^unexpected/, /^the JSON should begin here/], ['tru', /^unexpected/, /^nor is what follows JSON$/],
    ['{1:10,2:20}', /^unquoted key "1"/, /^unquoted key "2"/], ['{"age": 41,5}', /^a comma inside a number/],
  ]) { const s = said(t); want.forEach((w, i) => assert.match(s[i] || '', w, JSON.stringify([t, s]))); }
  assert.ok(!said('[1" , 2]').some((x) => /^a comma is missing/.test(x)));
});
test("YAML's list on its key's line", () => {
  const m = 'Unexpected block-seq-ind on same line with key';
  assert.match(problemWords(m, 'tags: - a\n', 6), /^a list cannot begin on the line of its key/); assert.match(problemWords(m, 'a: 1\n- b\n', 5), /^a "- " item where/); assert.match(problemWords(m), /^a "- " item where/);
});
test('a text that is no JSON, named for what it is', () => {
  for (const t of ['<https://example.com/a>', '<http://example.com>', 'true, false, null', 'null\ntrue\n']) assert.equal(notJson(t), '', t);
  for (const t of ['level=info msg="a b" port=8080\nlevel=warn msg="c" ms=5\n', 'time=10:30 level=info\ntime=10:31 level=warn\n']) assert.match(notJson(t), /^this is a log/, t);
  for (const t of ['A=1 # one\nB=2\n', 'PATH=/a /b\nB=1 c=2\n', 'NAME="Ann Berg"\nB=2\n']) assert.match(notJson(t), /settings file/, t);
  for (const t of ['<https.x/>', '<http>', '<a>x</a>']) assert.match(notJson(t), /^this is XML/, t);
});
test('in time as the text is long', () => {
  const a = Date.now(); for (const c of ['a=b ', 'a="', 'a=" ', '{ ', 'true ', 'null\n']) notJson(c.repeat(3e6 / c.length)); notJson('a=' + 'b'.repeat(3e6)); notJson('true' + ' '.repeat(3e6));
  const t = `{${' '.repeat(3e6)}{`; for (let i = 0; i < 200; i++) problemWords('unterminated object: missing }', t, 0); assert.ok(Date.now() - a < 2000);
});
