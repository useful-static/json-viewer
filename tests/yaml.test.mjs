// YAML (js/yaml.js): a YAML text converts to JSON text with each value's
// place in the YAML, the JSON tree out becomes YAML, numbers exact both ways,
// and what JSON cannot hold is a listed error at its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, yamlDocument, formatYaml, jsonToYaml, looksLikeYaml, isYamlName } from '../js/yaml.js';
import { parse } from '../js/json-parse.js';
import { parseCompact } from '../js/json-compact.js';
import { view, atOffsetC, descC, locateC } from '../js/compact-query.js';
import { fixtures, scalars, generatedDoc } from './sample-docs.mjs';

const Y = await loadYaml();
const toJson = (y) => yamlDocument(Y, y).text;
const errorsOf = (y) => yamlDocument(Y, y).errors.map((e) => `${e.line}: ${e.message}`);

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

test('YAML in: several documents are one array; none is null', () => {
  const r = yamlDocument(Y, '---\na: 1\n---\nb: 2\n');
  assert.equal(r.documents, 2);
  assert.deepEqual(JSON.parse(r.text), [{ a: 1 }, { b: 2 }]);
  const none = yamlDocument(Y, '# only a comment\n');
  assert.equal(none.text, 'null\n'); assert.deepEqual(none.errors, []);
});

test('YAML in: what JSON cannot hold is listed at its line, and the rest converts', () => {
  assert.deepEqual(errorsOf('a: 1\nb: .inf'), ['2: .inf has no JSON form (null here)']);
  assert.deepEqual(JSON.parse(toJson('a: 1\nb: .inf')), { a: 1, b: null });
  assert.match(errorsOf('a: .nan')[0], /no JSON form/);
  assert.match(errorsOf('a: &x [*x]')[0], /recursive alias/);
  assert.match(errorsOf('a: *nope')[0], /alias to no anchor/);
  assert.match(errorsOf('? [1]\n: 2')[0], /a map or list as a key/);
  assert.match(errorsOf('a: 1\na: 2')[0], /^2: Map keys must be unique/);
  // a syntax error: listed, and what came before it still converts
  const broken = yamlDocument(Y, 'a: 1\nb: [1,\n');
  assert.ok(broken.errors.length >= 1 && broken.errors.every((e) => e.severity === 'error' && e.line >= 2), JSON.stringify(broken.errors));
  assert.equal(JSON.parse(broken.text).a, 1);
  // an alias bomb trips the output bound, not memory
  const bomb = ['a: &a [x, x, x, x, x, x, x, x, x, x]', 'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
    'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]', 'd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]',
    'e: [*d, *d, *d, *d, *d, *d, *d, *d, *d, *d]'].join('\n');
  assert.throws(() => yamlDocument(Y, bomb, 100000), /too large/);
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

test('YAML positions: each value, its key and an alias, in the YAML text', () => {
  const src = 'a: 1\nb:\n  - x\n  - &r {k: v}\nc: *r\nd:\n';
  const d = yamlDocument(Y, src);
  const c = parseCompact(d.text);
  const at = (id) => src.slice(d.src.start[id], d.src.end[id]);
  const key = (id) => (d.src.key[id] < 0 ? null : src.slice(d.src.key[id], d.src.key[id] + 1));
  // compact ids are the values in written order (pre-order), as src's are
  const got = []; for (let id = 0; id < d.src.start.length; id++) got.push([c.text.slice(c.start[id], c.end[id]).replace(/\s+/g, ''), at(id), key(id)]);
  assert.deepEqual(got.slice(1), [
    ['1', '1', 'a'], ['["x",{"k":"v"}]', '- x\n  - &r {k: v}\n', 'b'], ['"x"', 'x', null], ['{"k":"v"}', '{k: v}', null], ['"v"', 'v', 'k'],
    ['{"k":"v"}', '*r', 'c'], ['"v"', '*r', 'c'], ['null', 'd', 'd'],
  ]);
});

test('Format for YAML: written again, comments kept; refused with errors', () => {
  assert.equal(formatYaml(Y, '# top\na:   1   # one\nb: [1,  2]\nc:\n    - x\n---\nz: 1\n'), '# top\na: 1 # one\nb: [1, 2]\nc:\n  - x\n---\nz: 1\n');
  assert.throws(() => formatYaml(Y, 'a: [1,\n'), /fix the problems/);
});

test('YAML tree queries: the node at a YAML offset, positions in the YAML', () => {
  const src = 'name: x\nlist:\n  - 1\n  - {k: v}\nref: &a [7]\nagain: *a\n';
  const d = yamlDocument(Y, src);
  const c = parseCompact(d.text); c.src = d.src;
  const pathAt = (s) => JSON.stringify(atOffsetC(c, src.indexOf(s)).parts);
  assert.equal(pathAt('name'), '[{"key":"name"}]');
  assert.equal(pathAt('x\n'), '[{"key":"name"}]');
  assert.equal(pathAt('1\n'), '[{"key":"list"},{"index":0}]');
  assert.equal(pathAt('v}'), '[{"key":"list"},{"index":1},{"key":"k"}]');
  // an alias is one place: the walk stops at it, not inside what it expands to
  assert.equal(pathAt('*a'), '[{"key":"again"}]');
  const loc = locateC(c, [{ key: 'list' }, { index: 1 }]);
  assert.equal(src.slice(loc.desc.start, loc.desc.end), '{k: v}');
  assert.equal(src.slice(descC(c, 0).start, descC(c, 0).end), src);
});

