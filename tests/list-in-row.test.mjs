// an object exported as CSV, one row: whether a list of it went into a cell, for the page to say
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listInRow } from '../js/limits.js';

const csv = (o) => { const q = (s) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s), t = (v) => (typeof v === 'string' ? v : JSON.stringify(v)); return `${Object.keys(o).map(q).join(',')}\n${Object.values(o).map((v) => q(t(v))).join(',')}\n`; };
test('a list in a cell, or in an object in one', () => {
  for (const v of [[1, 2], ['x'], [{ a: 1 }], [[1]], [true, false], [null], [''], [-1], { rows: [{ a: 1 }] }, { data: { items: [1] } }]) for (const o of [{ c: v }, { a: 'x, "y"\nz', c: v, d: 5 }, { 'k\n"ey': 1, c: v }]) assert.equal(listInRow(csv(o)), true, JSON.stringify(o));
});
test('none', () => {
  for (const o of [{ a: 1, b: 'x' }, { note: '[1] see below', n: 5 }, { note: 'see, [1] below' }, { 'k\n[1]': 5 }, { c: [] }, { c: { a: 1 } }, { c: { a: [] } }, { a: '' }]) assert.equal(listInRow(csv(o)), false, JSON.stringify(o));
  assert.equal(listInRow(''), false); assert.equal(listInRow('a'), false); assert.equal(listInRow('a\n"[1'), false); assert.equal(listInRow('a\n1\n[1]\n'), false);
});
test('in time as the text is long', () => {
  const t = Date.now(); listInRow(`a\n"${'""'.repeat(3e6)}"\n`); listInRow(`a\n{${'"":['.repeat(1e6)}\n`); listInRow('a\n' + ','.repeat(3e6));
  assert.ok(Date.now() - t < 4000);
});
