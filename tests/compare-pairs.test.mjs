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
test('long lists, all other, are not paired at any price', () => {
  let s = 7; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) >> 8, list = (n) => Array.from({ length: n }, () => Array.from({ length: 200 }, () => r() % 1000));
  const a = list(64), b = list(63), t0 = performance.now(); diff(a, b);
  assert.ok(performance.now() - t0 < 3000, 'took ' + (performance.now() - t0)); // (7 s without its bound, 0.3 with it)
});
