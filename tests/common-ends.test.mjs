import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commonEnds } from '../js/common-ends.js';

const naive = (a, b) => {
  const n = Math.min(a.length, b.length);
  let p = 0; while (p < n && a[p] === b[p]) p++;
  let s = 0; while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return [p, s];
};

test('commonEnds equals a char-by-char scan, across block sizes', () => {
  let seed = 5;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % k; };
  const base = Array.from({ length: 200000 }, (_, i) => 'ab\n {}'[(i * 7 + (i >> 9)) % 6]).join('');
  const cases = [['', ''], ['', 'a'], ['a', 'a'], ['ab', 'b'], ['aa', 'aaa'], ['abcabc', 'abc'], [base, base], [base, base + 'x'], ['x' + base, base]];
  for (let i = 0; i < 300; i++) {
    const p = rnd(base.length + 1), len = rnd(i % 3 ? 40 : 70000);
    const ins = 'ab\n {}'.slice(0, rnd(7)).repeat(rnd(4));
    const b = base.slice(0, p) + ins + base.slice(Math.min(base.length, p + len));
    cases.push(i % 2 ? [base, b] : [b, base]);
  }
  for (const [a, b] of cases) {
    const got = commonEnds(a, b);
    assert.deepEqual(got, naive(a, b), `${a.length}/${b.length}`);
    assert.equal(a.slice(0, got[0]) + a.slice(got[0], a.length - got[1]) + a.slice(a.length - got[1]), a);
    assert.ok(got[0] + got[1] <= Math.min(a.length, b.length));
  }
});
