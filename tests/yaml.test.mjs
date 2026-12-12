// YAML import and export (js/yaml.js): YAML in becomes JSON text, the JSON
// tree out becomes YAML, numbers exact both ways, and what JSON cannot hold is
// an error naming its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, yamlToJson, jsonToYaml, looksLikeYaml, isYamlName } from '../js/yaml.js';
import { parse } from '../js/json-parse.js';
import { parseCompact } from '../js/json-compact.js';
import { view } from '../js/compact-query.js';
import { fixtures, scalars, generatedDoc } from './sample-docs.mjs';

const Y = await loadYaml();
const toJson = (y) => yamlToJson(Y, y).text;

test('YAML in: maps, lists, scalars, anchors, as pretty JSON', () => {
  const y = [
    '# a comment', 'name: json.place', 'port: 8080', 'on: yes', 'none:', 'tilde: ~',
    'list:', '  - a', '  - {x: 1, y: [true, null]}', '  - - 1', '    - 2',
    'anchor: &a {k: v}', 'again: *a', '"quoted: key": "line\\nbreak"', 'block: |', '  two', '  lines', '',
  ].join('\n');
  assert.deepEqual(JSON.parse(toJson(y)), {
    name: 'json.place', port: 8080, on: 'yes', none: null, tilde: null,
    list: ['a', { x: 1, y: [true, null] }, [1, 2]],
    anchor: { k: 'v' }, again: { k: 'v' }, 'quoted: key': 'line\nbreak', block: 'two\nlines\n',
  });
  assert.equal(toJson('a: 1'), '{\n  "a": 1\n}\n');
  assert.equal(toJson('[]'), '[]\n');
  assert.equal(toJson('plain'), '"plain"\n');
});

test('YAML in: numbers exact -- as written when JSON spells them so, else no rounding', () => {
  // (a YAML-only spelling past 2^53 is read without rounding: BigInt)
  assert.match(toJson('h: 0x1FFFFFFFFFFFFFFF\np: +9007199254740993'), /"h": 2305843009213693951,\n  "p": 9007199254740993\n/);
  const j = toJson('big: 9001111111140993123\nneg: -12345678901234567890\nratio: 1.10\nexp: 1.5e+300\nhex: 0x1F\noct: 0o17\nplus: +5\n');
  assert.match(j, /"big": 9001111111140993123,/);
  assert.match(j, /"neg": -12345678901234567890,/);
  assert.match(j, /"ratio": 1\.10,/);
  assert.match(j, /"exp": 1\.5e\+300,/);
  assert.match(j, /"hex": 31,/);
  assert.match(j, /"oct": 15,/);
  assert.match(j, /"plus": 5\n/);
});

test('YAML in: several documents are one array; none is an error', () => {
  const r = yamlToJson(Y, '---\na: 1\n---\nb: 2\n');
  assert.equal(r.documents, 2);
  assert.deepEqual(JSON.parse(r.text), [{ a: 1 }, { b: 2 }]);
  assert.throws(() => yamlToJson(Y, '# only a comment\n'), /YAML: no document/);
});

test('YAML in: what JSON cannot hold is an error naming its line', () => {
  assert.throws(() => toJson('a: 1\nb: .inf'), /\.inf has no JSON form \(line 2\)/);
  assert.throws(() => toJson('a: .nan'), /no JSON form/);
  assert.throws(() => toJson('a: &x [*x]'), /recursive alias/);
  assert.throws(() => toJson('? [1]\n: 2'), /a map or list as a key/);
  assert.throws(() => toJson('a: 1\na: 2'), /^Error: YAML: Map keys must be unique/);
  assert.throws(() => toJson('a: [1,'), /^Error: YAML: /);
  // an alias bomb trips the output bound, not memory
  const bomb = ['a: &a [x, x, x, x, x, x, x, x, x, x]', 'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
    'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]', 'd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]',
    'e: [*d, *d, *d, *d, *d, *d, *d, *d, *d, *d]'].join('\n');
  assert.throws(() => yamlToJson(Y, bomb, 100000), /too large/);
});

test('JSON out as YAML: reads back as the same JSON, numbers as written', () => {
  const docs = [
    ...fixtures().map(([, text]) => text), ...scalars, generatedDoc(),
    '{"big":9001111111140993123,"f":1.10,"e":-2.5E-7,"s":["yes","no","y","null","~","1","-1","",' +
      '" lead","trail ","a: b","a #c","/usr/bin","a.b","é","line\\nbreak","tab\\t","\\u0000"],' +
      '"k e y":{"":[[],{}],"1":[[1,[2,3]],{"x":{"y":[null]}}]},"true":false}',
    '[1,[2,[3,[]]],{"a":[{"b":1,"c":2}]}]', '[[[1,2],3],[[4]],[{"a":[[5]]}]]', '"top"', '42', 'null', '{}', '[]',
  ].filter((d) => typeof d === 'string');
  let n = 0;
  for (const d of docs) {
    const t = parse(d);
    if (t.errors.length) continue;
    for (const root of [t.root, view(parseCompact(d), 0)]) {
      const y = jsonToYaml(root);
      const back = toJson(y);
      // the same values, and the same number spellings
      assert.deepEqual(parse(back).root && JSON.parse(back.replace(/(\d{16,})/g, '"$1"')), JSON.parse(d.replace(/(\d{16,})/g, '"$1"')), `${d.slice(0, 60)}\n--- yaml ---\n${y}`);
      for (const num of d.match(/-?\d+\.\d+([eE][+-]?\d+)?|\d{16,}/g) || []) assert.ok(y.includes(num), `${num} in ${y}`);
      n++;
    }
  }
  assert.ok(n >= 10, `round trips: ${n}`);
  assert.equal(jsonToYaml(parse('{"a":{"b":[1,{"c":"d"}]},"e":[]}').root), 'a:\n  b:\n    - 1\n    - c: d\ne: []\n');
});

test('JSON out as YAML: a document with errors is refused', () => {
  assert.throws(() => jsonToYaml(parse('{"a": tru}').root), /has errors/);
});

test('what reads as YAML, and YAML file names', () => {
  for (const s of ['a: 1', 'name: x\nlist:\n  - 1', '- a\n- b', '---\nx', '# c\nkey: v']) assert.equal(looksLikeYaml(s), true, s);
  // (JSON's start, even with a YAML line after it: a JSON fragment is the repairer's, not YAML)
  for (const s of ['{"a": 1}', '[1, 2]', '"str"', '42', 'true', '', '  \n', '{a: 1}', '\uFEFF{"a":1}', '"a": 1, "b": 2', '"a": 1\nb: 2']) assert.equal(looksLikeYaml(s), false, s);
  for (const s of ['a.yaml', 'B.YML', 'https://x/y/c.yml?raw=1']) assert.equal(isYamlName(s), true, s);
  for (const s of ['a.json', 'yaml', 'a.yaml.json', '']) assert.equal(isYamlName(s), false, s);
});
