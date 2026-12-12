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
