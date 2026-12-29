// Compare: many rows whose ids are counted from another number, all else as it was: one change a row
import test from 'node:test';
import assert from 'node:assert/strict';
import { diff } from '../js/diff.js';

const rows = (n, from, key = 'id') => Array.from({ length: n }, (_, i) => ({ [key]: i + from, name: 'person ' + (i * 7919 % 1000), city: 'c' + (i * 31 % 97), seen: i * 37 }));
test('rows numbered from 1 where they were from 0: their numbers alone', () => {
  for (const n of [63, 64, 300, 2500]) for (const key of ['id', 'rank']) {
    const d = diff(rows(n, 0, key), rows(n, 1, key)); // (from 64 on 4 a row: each beside its neighbour)
    assert.equal(d.length, n, `${n} ${key}`); assert.ok(d.every((c) => c.parts[1].key === key));
  }
  assert.equal(diff(rows(300, 0), rows(300, 0).map((r) => ({ ...r, seen: -1 })).reverse()).positional, true); // (sorted the other way: not in step, said)
  const l = (from) => rows(200, from).map(Object.values);
  assert.equal(diff(l(0), l(1)).length, 200);
});
