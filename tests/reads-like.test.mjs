// What a text that is no YAML reads like, and texts that took minutes to be looked at.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffYaml, readsLike } from '../js/yaml.js';
import { looksLikeCsv, sniffDelimiter } from '../js/csv-import.js';
import { jsonAround } from '../js/json-around.js';
import { afterComments } from '../js/limits.js';

const quick = (what, f) => { const t0 = performance.now(), r = f(), ms = performance.now() - t0; assert.ok(ms < 1500, `${what}: ${ms} ms`); return r; };
test('comments first in a CRLF text, no key below them: at once', () => {
  const c = '# a line of a licence\r\n'.repeat(22), many = '# c\r\n'.repeat(2000);
  for (const [end, yaml] of [['- a\r\n- b\r\n', true], ['-\r\n  a\r\n', true], ['? a\r\n: b\r\n', true], ['some words\r\n', false], ['a,b\r\n1,2\r\n', false], ['#!/bin/sh\r\necho a\r\n', false]]) {
    assert.equal(quick('22 ' + end, () => sniffYaml(c + end)), yaml, end);
    assert.equal(quick('2,000 ' + end, () => sniffYaml(many + end)), yaml, end);
  }
  assert.equal(sniffYaml('%YAML 1.2\r\n---\r\n? a\r\n: b\r\n'), true);
});
test('long runs of spaces and long lines: at once', () => {
  const s = ' '.repeat(100000);
  assert.equal(quick('a cell', () => sniffDelimiter(`a,b;c\n1;${s},5x\n`)), ',');
  quick('prose', () => looksLikeCsv(`Hello, ${'word '.repeat(40000)}end\nx, y`));
  assert.equal(quick('after a quote', () => jsonAround(`a = '{"a":1}'${s}x`)), null);
  assert.deepEqual(jsonAround(`a = '{"a":1}' ; `).text, '{"a":1}');
  assert.equal(afterComments('//'.repeat(5000) + '\n{'), 10001);
});
test('a cell with a decimal comma, a first line that ends as a sentence', () => {
  for (const v of ['1,5', ' - € 1.234,56 ', 'EUR -2,5 %', '+1,5 Std.']) assert.equal(sniffDelimiter(`a,b;c\n1;${v}\n`), ';', v);
  assert.equal(looksLikeCsv('We met on Monday, and it was fine.\nThen we left, all of us.'), false);
  assert.equal(looksLikeCsv('City, Avg. temp. max.\nOslo, 12'), true);
});
test('what it reads like, in words', () => {
  for (const [t, w] of [
    ['TypeError: x is null\n    at <anonymous>:1:7', 'an error with its stack trace'], ['Error: x\n    at div\n    at App (http://127.0.0.1/a.js:1:2)', 'an error with its stack trace'],
    ['def f(x):\r\n    return x', 'Python code'], ['2024-01-05 10:00:00 INFO start: ok\n2024-01-05 10:00:01 INFO stop: ok', 'a log'],
    ['fill: red;\nstroke: blue;', 'lines of a style sheet or of a type'], ['$main: #333;\n$side: #444;', 'lines of a style sheet or of a type'], ['a: Foo | null;\nb: Bar;', 'lines of a style sheet or of a type'],
  ]) { assert.equal(readsLike(t), w, t); assert.equal(sniffYaml(t), false, t); }
  // (a broken JSON, members without braces, YAML, prose: nothing said)
  for (const t of ['', '{"a": 1,}', '[1, 2', 'a: 1,\nb: 2,', '"a": 1,\n"b": 2', 'a: 1\nb: 2', 'Note: this is important.', 'some words', 'a,b\n1,2', '{a: 1; b: 2}']) assert.equal(readsLike(t), '', t);
  for (const t of ['Error: disk full\n  at 10:30:15 it stopped', 'Error:\n  at startup: exit\n  at shutdown: stop', 'content: Hello;\norder: 5;', 'up: CREATE TABLE a (id int);\ndown: DROP TABLE a;']) assert.equal(sniffYaml(t), true, t);
});
test('a table with times first is not called a log, two "at" lines alone no stack trace', () => {
  for (const t of ['Jan  5 10:00:00\ta\t5\nJan  5 10:00:01\tb\nJan  5 10:00:02\tb\t7', '2024-01-05 10:00:00\ta\t5\n2024-01-05 10:00:01\tb', '2024-01-05 10:00:00 UTC,5,6\n2024-01-05 10:00:01 UTC,5']) { assert.equal(readsLike(t), '', t); assert.equal(sniffYaml(t), false, t); }
  for (const t of ['Jan  5 10:00:00 host app[1]: up\nJan  5 10:00:01 host app[1]: down', '2024-01-05T10:00:00Z start: a\n2024-01-05T10:00:01Z stop: b']) assert.equal(readsLike(t), 'a log', t);
  assert.equal(sniffYaml('Error: x\n  at noon\n  at home'), true);
  assert.equal(readsLike('Error: x\n    at div\n    at span\n    at App (http://127.0.0.1/a.js:1:2)'), 'an error with its stack trace');
});
test('a log whose logger has a name before the level is no table', () => {
  assert.equal(looksLikeCsv('2024-01-05 10:00:00,123 myapp INFO start\n2024-01-05 10:00:01,456 myapp ERROR stop'), false);
  assert.equal(looksLikeCsv('2024-01-05 10:00:00,250 EUR\n2024-01-05 10:00:01,300 EUR'), true);
});
test('a comment after a command, its apostrophe no quote: the command below it is not dropped', () => {
  assert.equal(jsonAround(`curl http://127.0.0.1/ -d '{"a": 1}' # it's one\ncurl http://127.0.0.1/b -d 'x'`), null);
  assert.equal(jsonAround(`curl http://127.0.0.1/ -d '{"a": 1}' # one`).text, '{"a": 1}');
  assert.equal(jsonAround(`curl http://127.0.0.1/#a -d '{"a": 1}'`).text, '{"a": 1}');
});
test('the words of a stack trace on Windows line ends', () => {
  assert.equal(readsLike('Error: x\r\n   at A.B(C c)\r\n'), 'an error with its stack trace');
  assert.equal(readsLike('Error: x\r\n'), '');
});
