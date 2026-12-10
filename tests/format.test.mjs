import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { pretty, minify } from '../js/format.js';

test('pretty and minify round-trip to the same value', () => {
  const docs = ['{"a":1,"b":[true,null,"x"]}', '[1,2,3]', '{"nested":{"k":"v"}}', '"s"', '42'];
  for (const d of docs) {
    const r = parse(d);
    assert.equal(r.ok, true);
    assert.deepEqual(JSON.parse(pretty(r.root)), JSON.parse(d));
    assert.deepEqual(JSON.parse(minify(r.root)), JSON.parse(d));
  }
});

test('minify has no insignificant whitespace', () => {
  const r = parse('{ "a" : [ 1 , 2 ] }');
  assert.equal(minify(r.root), '{"a":[1,2]}');
});

test('pretty honours indent', () => {
  const r = parse('{"a":1}');
  assert.equal(pretty(r.root, 4), '{\n    "a": 1\n}');
  assert.equal(pretty(r.root, 2), '{\n  "a": 1\n}');
});

test('big integer survives format exactly', () => {
  const r = parse('{"id":9001111111140993,"f":1.0,"e":1e3}');
  const out = minify(r.root);
  assert.match(out, /9001111111140993/);
  assert.match(out, /1\.0/);
  assert.match(out, /1e3/);
});

test('empty containers format compactly', () => {
  assert.equal(minify(parse('{}').root), '{}');
  assert.equal(minify(parse('[]').root), '[]');
  assert.equal(pretty(parse('{"a":{},"b":[]}').root), '{\n  "a": {},\n  "b": []\n}');
});

test('strings are re-encoded safely', () => {
  const r = parse('{"k":"a\\u0000b\\"c"}');
  const out = minify(r.root);
  assert.deepEqual(JSON.parse(out), { k: 'a\u0000b"c' });
});