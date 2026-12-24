import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parsePath, formatPath, resolvePath, pathOf } from '../js/path.js';

test('parsePath handles dots, brackets and quoted keys', () => {
  assert.deepEqual(parsePath('a.b[0].c'), [{ key: 'a' }, { key: 'b' }, { index: 0 }, { key: 'c' }]);
  assert.deepEqual(parsePath('a.0.b'), [{ key: 'a' }, { index: 0 }, { key: 'b' }]);
  assert.deepEqual(parsePath('["x y"][1]'), [{ key: 'x y' }, { index: 1 }]);
  assert.deepEqual(parsePath('$.a'), [{ key: 'a' }]);
  assert.deepEqual(parsePath(''), []);
});

test('formatPath round-trips', () => {
  for (const s of ['a.b[0].c', '["x y"][1]', 'a[0][1]']) {
    assert.equal(formatPath(parsePath(s)), s);
  }
});

test('resolvePath walks the tree', () => {
  const r = parse('{"a":[{"b":7}]}');
  const n = resolvePath(r.root, parsePath('a[0].b'));
  assert.equal(n.type, 'number');
  assert.equal(n.raw, '7');
  assert.equal(resolvePath(r.root, parsePath('a[9]')), null);
  assert.equal(resolvePath(r.root, parsePath('zz')), null);
});

test('pathOf builds the address of a node', () => {
  const r = parse('{"a":[{"b":7}]}');
  const target = r.root.children[0].node.children[0].children[0].node;
  assert.equal(formatPath(pathOf(r.root, target)), 'a[0].b');
});

test('jsonPath: what people see -- no "." before an index or a quoted key', async () => {
  const { jsonPath } = await import('../js/path.js');
  assert.equal(jsonPath([]), '$');
  assert.equal(jsonPath([{ key: 'a' }, { index: 0 }]), '$.a[0]');
  assert.equal(jsonPath([{ index: 1 }]), '$[1]');
  assert.equal(jsonPath([{ key: 'x y' }]), '$["x y"]');
});

test('pointerParts: a JSON Pointer read against its value', async () => {
  const { pointerParts } = await import('../js/path.js');
  const doc = { a: [{ 'x/y': 1, '~t': 2 }], 0: { 1: true } };
  assert.deepEqual(pointerParts(doc, ''), []);
  assert.deepEqual(pointerParts(doc, '/a/0/x~1y'), [{ key: 'a' }, { index: 0 }, { key: 'x/y' }]);
  assert.deepEqual(pointerParts(doc, '/a/0/~0t'), [{ key: 'a' }, { index: 0 }, { key: '~t' }]);
  assert.deepEqual(pointerParts(doc, '/0/1'), [{ key: '0' }, { key: '1' }]);
  assert.deepEqual(pointerParts([[5]], '/0/0'), [{ index: 0 }, { index: 0 }]);
});

test('formatPath -> parsePath round-trips any key: "$" keys, escapes', () => {
  for (const key of ['$schema', '$', 'a\nb', 'tab\there', 'q"uote', 'é\u0001', 'back\\slash', '0', 'x y']) {
    assert.deepEqual(parsePath(formatPath([{ key }, { key: 'x' }])), [{ key }, { key: 'x' }], JSON.stringify(key));
  }
  assert.deepEqual(parsePath('$.a'), [{ key: 'a' }]);
  assert.deepEqual(parsePath('$["a.b"]'), [{ key: 'a.b' }]);
  assert.deepEqual(parsePath('$'), []);
});

test('parsePath: a dotted number is an index, marked as dotted (perhaps an object key "0")', () => {
  const p = parsePath('obj.0[1]');
  assert.deepEqual(p, [{ key: 'obj' }, { index: 0 }, { index: 1 }]);
  assert.equal(p[1].dotted, true);
  assert.equal(p[2].dotted, undefined);
});

test('JSONPath query: a wrong function argument is said where it begins, not after the ")"', async () => {
  const { jsonPath: query } = await import('../js/jsonpath.js');
  assert.throws(() => query({ a: [] }, '$.a[?length(@.*) > 1]'), /at character 13$/);
  assert.throws(() => query({ a: [] }, '$[?count(1) == 1]'), /count\(\) takes a query at character 10$/);
  assert.throws(() => query({ a: [] }, '$[?count(@.a, @.b) == 1]'), /takes 1 argument at character 4$/);
  // (a comparison's operands too: at the wrong one's start, not after the right one)
  assert.throws(() => query({ a: [] }, '$.a[?@.* > 1]'), /at character 6$/);
  assert.throws(() => query({ a: [] }, '$.a[?length(@.a) > @.*]'), /at character 20$/);
  assert.doesNotThrow(() => query({ a: [{ b: 2, c: 1 }] }, '$.a[?@.b > 1 && @.c]'));
});
