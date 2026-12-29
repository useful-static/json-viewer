// Compare: many rows, each changed, and one more or one less: by their ids past the bounds of the likeness pairing
import test from 'node:test';
import assert from 'node:assert/strict';
import { diff } from '../js/diff.js';

const row = (i, t) => ({ id: i, name: 'person ' + (i * 7919 % 1000), city: 'c' + (i * 31 % 97), seen: t + i });
const rows = (n, t) => Array.from({ length: n }, (_, i) => row(i, t));
test('64 rows and more, each changed, one put in or taken out: each change once', () => {
  for (const n of [63, 64, 100, 1000]) {
    const inn = diff(rows(n, 1000), [row(-1, 0), ...rows(n, 9000)]), out = diff(rows(n, 1000), rows(n, 9000).slice(1));
    assert.equal(inn.length, n + 1, `${n}, one in`); // (from 64 on by position: 257, 401, 4,001)
    assert.equal(out.length, n, `${n}, one out`);
    assert.deepEqual([inn[0].kind, inn[0].path, inn[1].path, out[0].kind, out[0].path], ['added', '$[0]', '$[0].seen', 'removed', '$[0]']);
    assert.ok(!inn.positional && !out.positional);
  }
});
test('past the first 5,000 too: the ones listed are the changes made, not said by position', () => {
  const d = diff(rows(6000, 1000), [row(-1, 0), ...rows(6000, 9000)]);
  assert.ok(d.truncated && !d.positional); assert.equal(d.filter((c) => /\.seen$/.test(c.path)).length, 4999);
});
test('rows with long lists in them, past the work a diff may do for likeness', () => {
  const f = (z) => Array.from({ length: 60 }, (_, i) => ({ id: i, l: [...z, ...Array.from({ length: 300 }, (_, j) => (i * j * 7) % 9)] }));
  assert.equal(diff(f([]), f([1]).slice(1)).length, 60); // (more than 5,000)
});
test('rows with nothing to tell them by: by position, and said so', () => {
  const f = (t) => Array.from({ length: 100 }, (_, i) => ({ on: i % 2 > 0, name: 'p' + i, seen: t + i }));
  assert.equal(diff(f(1), [{ on: true, name: 'new', seen: 0 }, ...f(900)]).positional, true);
  assert.ok(!diff(f(1), f(900)).positional); // (in place)
  assert.ok(!diff(Array.from({ length: 200 }, (_, i) => i), Array.from({ length: 201 }, (_, i) => i + 1000)).positional); // (values alone: by position is the fewest)
});
