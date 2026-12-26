// YAML's Format keeps the lines a text was written in, and twice is as once; blank lines of spaces before a CSV's header
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from '../vendor/yaml.mjs';
import { formatYaml, yamlDocument } from '../js/yaml.js';
import { csvToJson } from '../js/csv-import.js';

test('wrapped and folded YAML text keeps its lines', () => {
  for (const s of ['a: one two\n  three\nb: "one\n  two"\nc: \'one\n\n  two\'\n', 'a: >+\n  one\n  two\n\nb: 1\n', 'a: >2\n    one\n  two\n', 'a: > # note\n  one\n  two\n', 'a: !!str >\n  one\n  two\n', 'a: !Sub >-\n  one\n  two\n', '- one\n  two\n- x\n']) assert.equal(formatYaml(Y, s), s);
});
test('a second YAML Format changes nothing', () => {
  for (const s of ['- # note\n  a: 1\n- b: 2\n', 'a: &x # note\n  b: 1\nc: *x\n', '&r # r\na: 1\nb: 2\n', 'a: !!map\n  # under\n  b: 1\n', '-\n  # under\n  - 1\n  - 2\n', 'k: # c\n  - # d\n    x: 1\n']) {
    const f = formatYaml(Y, s); assert.equal(formatYaml(Y, f), f, s);
    assert.equal(yamlDocument(Y, f, Infinity).text, yamlDocument(Y, s, Infinity).text);
    for (const m of s.match(/# \w+/g)) assert.ok(f.includes(m), s);
  }
});
test('lines of spaces before a CSV header are blank', () => {
  const rows = (t) => JSON.parse(csvToJson(t, ',').text);
  for (const t of ['   \na,b\n1,2\n', '\ufeff  \r\n \r\na,b\r\n1,2\r\n', '\n\na,b\n1,2\n']) assert.deepEqual(rows(t), [{ a: 1, b: 2 }]);
  assert.deepEqual(rows('  \n a,b\n1,2\n').length, 1);
  assert.throws(() => csvToJson('  \na,b\n1,"2\n', ','), /on line 3/);
  assert.throws(() => csvToJson('  \n a,b\n1,"2\n', ','), /on line 3/);
});
