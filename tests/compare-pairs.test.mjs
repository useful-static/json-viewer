// Compare: changed items between two equal ones, paired by likeness where the list is then shorter
import test from 'node:test';
import assert from 'node:assert/strict';
import { diff } from '../js/diff.js';

const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: i, n: 'name ' + i, v: i * 7, w: 1 }));
test('one row out, or one in, among rows all changed: each change once', () => {
  const a = rows(60), b = a.map((o) => ({ ...o, v: o.v + 1 })), out = b.filter((o) => o.id !== 10), inn = [{ id: -1, n: 'new', v: 0, w: 0 }, ...b];
  assert.equal(diff(a, b).length, 60);
  assert.equal(diff(a, out).length, 60); // (by position: 206)
  assert.equal(diff(a, inn).length, 61);
  assert.deepEqual(diff(a, out).filter((d) => d.kind === 'removed').map((d) => d.parts), [[{ index: 10 }]]);
});
test('rows changed in place stay paired in place', () => {
  assert.deepEqual(diff([{ id: 1, n: 'a', v: 1 }, { id: 2, n: 'b', v: 2 }], [{ id: 1, n: 'z', v: 9 }, { id: 2, n: 'b', v: 3 }]).map((d) => d.parts.map((p) => p.key ?? p.index).join('.')), ['0.n', '0.v', '1.v']);
});
test('rows of many values, all new, are changed in place: by their id, or none moved', () => {
  const row = (id, f) => Object.fromEntries([...(id ? [['id', id]] : []), ...Array.from({ length: 12 }, (_, i) => ['m' + i, f + i])]), kinds = (a, b) => [...new Set(diff(a, b).map((d) => d.kind))].join();
  assert.equal(kinds([row('w1', 0), row('w2', 100)], [row('w1', 200), row('w2', 300)]), 'changed');
  assert.equal(kinds([row(0, 0), row(0, 100)], [row(0, 200), row(0, 300)]), 'changed');
  const l = (id, f) => [id, ...Object.values(row(0, f))]; assert.equal(kinds([l('w1', 0), l('w2', 100)], [l('w1', 200), l('w2', 300)]), 'changed');
  assert.deepEqual(diff([{ id: 1, a: 1, b: 2, c: 3, d: 4, e: 5 }, { id: 2, a: 1 }], [{ id: 78, a: 9, b: 8, c: 7, d: 6, e: 0 }, { id: 2, a: 5 }]).map((d) => d.kind).sort(), ['added', 'changed', 'removed']); // (a row replaced by another)
  const out = diff([row('w1', 0), row('w2', 100), row('w3', 400)], [row('w1', 200), row('w3', 300)]); // (w2 out, the others all new)
  assert.deepEqual(out.filter((d) => d.parts.length === 1).map((d) => [d.kind, d.parts[0].index]), [['removed', 1]]);
});
test('long lists, all other, are not paired at any price', () => {
  let s = 7; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) >> 8, list = (n) => Array.from({ length: n }, () => Array.from({ length: 200 }, () => r() % 1000));
  const a = list(64), b = list(63), t0 = performance.now(); diff(a, b);
  assert.ok(performance.now() - t0 < 3000, 'took ' + (performance.now() - t0)); // (7 s without its bound, 0.3 with it)
});
