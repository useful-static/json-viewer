import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonPath } from '../js/jsonpath.js';
import { diff } from '../js/diff.js';
import { collectValues } from '../js/tree-query.js';

const doc = { a: { b: 7 }, items: [{ name: 'x', status: 'ok' }, { name: 'y', status: 'warn' }, { name: 'z', status: 'ok' }], n: [10, 20, 30, 40] };

test('jsonPath child and index', () => {
  assert.deepEqual(jsonPath(doc, '$.a.b').map((m) => m.value), [7]);
  assert.deepEqual(jsonPath(doc, '$.n[1]').map((m) => m.value), [20]);
  assert.deepEqual(jsonPath(doc, '$.n[-1]').map((m) => m.value), [40]);
  assert.deepEqual(jsonPath(doc, "$['a']['b']").map((m) => m.value), [7]);
});

test('jsonPath wildcard and recursive descent', () => {
  assert.deepEqual(jsonPath(doc, '$.items[*].name').map((m) => m.value), ['x', 'y', 'z']);
  assert.deepEqual(jsonPath(doc, '$..name').map((m) => m.value), ['x', 'y', 'z']);
  assert.deepEqual(jsonPath(doc, '$.n[*]').map((m) => m.value), [10, 20, 30, 40]);
});

test('jsonPath slice', () => {
  assert.deepEqual(jsonPath(doc, '$.n[1:3]').map((m) => m.value), [20, 30]);
  assert.deepEqual(jsonPath(doc, '$.n[0:4:2]').map((m) => m.value), [10, 30]);
});

test('jsonPath filter', () => {
  assert.deepEqual(jsonPath(doc, "$.items[?(@.status=='ok')].name").map((m) => m.value), ['x', 'z']);
  assert.deepEqual(jsonPath(doc, '$.items[?(@.name)]').length, 3);
});

test('jsonPath no match returns empty', () => {
  assert.deepEqual(jsonPath(doc, '$.nope'), []);
  assert.deepEqual(jsonPath(doc, '$.n[99]'), []);
});

test('diff identical is empty', () => {
  assert.deepEqual(diff({ a: 1 }, { a: 1 }), []);
  assert.deepEqual(diff([1, 2], [1, 2]), []);
});

test('diff object add/remove/change', () => {
  const d = diff({ a: 1, b: 2 }, { a: 9, c: 3 });
  const by = Object.fromEntries(d.map((x) => [x.path, x.kind]));
  assert.equal(by['$.a'], 'changed');
  assert.equal(by['$.b'], 'removed');
  assert.equal(by['$.c'], 'added');
});

test('diff array add/remove/change', () => {
  const d = diff([1, 2, 3], [1, 5]);
  const by = Object.fromEntries(d.map((x) => [x.path, x.kind]));
  assert.equal(by['$[1]'], 'changed');
  assert.equal(by['$[2]'], 'removed');
  const d2 = diff([1], [1, 2]);
  assert.equal(d2[0].kind, 'added');
});

test('diff nested and type change', () => {
  const d = diff({ a: { x: 1 } }, { a: { x: 2 } });
  assert.equal(d[0].path, '$.a.x');
  assert.equal(d[0].kind, 'changed');
  const t = diff({ a: 1 }, { a: '1' });
  assert.equal(t[0].kind, 'changed');
});

test('diff respects the cap', () => {
  const a = Array.from({ length: 100 }, (_, i) => i);
  const b = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.ok(diff(a, b, 10).length <= 10);
});

test('collectValues parses single and multiple top-level values', () => {
  assert.deepEqual(collectValues('{"a":1}'), [{ a: 1 }]);
  assert.deepEqual(collectValues('1\n2\n3'), [1, 2, 3]);
  assert.deepEqual(collectValues('"alpha"'), ['alpha']);
  // jq-style pretty-printed multi-value output
  assert.deepEqual(collectValues('{\n  "a": 1\n}\n{\n  "a": 2\n}'), [{ a: 1 }, { a: 2 }]);
  assert.deepEqual(collectValues(''), []);
  assert.deepEqual(collectValues('   '), []);
});