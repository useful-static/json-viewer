import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildModel, segmentAt, rowIndexForPath, parentPathOf } from '../js/tree-model.js';
import { parsePath, formatPath } from '../js/path.js';

const rootDesc = { type: 'array', size: 10, start: 0, end: 100 };
function entry(parts, type, size, index, desc) {
  const path = formatPath(parts);
  return [path, { parts, path, type, size, index, parentPath: parentPathOf(parts), desc: desc || { type, size } }];
}

test('collapsed root is one row', () => {
  const m = buildModel(rootDesc, new Map());
  assert.equal(m.totalRows, 1);
  assert.equal(m.segments.length, 1);
});

test('expanded root is one segment, not N row objects', () => {
  const m = buildModel(rootDesc, new Map([entry([], 'array', 10, 0)]));
  assert.equal(m.totalRows, 11);
  assert.equal(m.segments.length, 2); // root row + one 10-child segment
  assert.equal(m.childRowStart.get(''), 1);
  const at = segmentAt(m.segments, 5);
  assert.equal(at.childIndex, 4);
  assert.equal(rowIndexForPath(m, '', 7), 8);
});

test('nested expansion splits the parent range and shifts later rows', () => {
  const child = { type: 'object', size: 4, start: 30, end: 50 };
  const m = buildModel(rootDesc, new Map([
    entry([], 'array', 10, 0),
    entry([{ index: 3 }], 'object', 4, 3, child),
  ]));
  // root row + [0..2] + child3 row + its 4 children + [4..9]
  assert.equal(m.totalRows, 1 + 3 + 1 + 4 + 6);
  assert.equal(m.childRowStart.get('[3]'), 5);
  assert.equal(rowIndexForPath(m, '[3]', 2), 7);
  // a root child after the expanded [3] sits below [3]'s 4 children
  assert.equal(rowIndexForPath(m, '', 3), 4);
  assert.equal(rowIndexForPath(m, '', 4), 9);
  assert.equal(rowIndexForPath(m, '', 9), 14);
  assert.equal(rowIndexForPath(m, '', 10), null);
  const at4 = segmentAt(m.segments, 4);
  assert.equal(at4.seg.single.path, '[3]');
  const at7 = segmentAt(m.segments, 7);
  assert.equal(at7.seg.path, '[3]');
  assert.equal(at7.childIndex, 2);
  const at9 = segmentAt(m.segments, 9);
  assert.equal(at9.seg.path, '');
  assert.equal(at9.childIndex, 4);
});

test('object children order by insertion index, not key name', () => {
  const objRoot = { type: 'object', size: 3, start: 0, end: 50 };
  const m = buildModel(objRoot, new Map([
    entry([], 'object', 3, 0),
    entry([{ key: 'z' }], 'array', 2, 2), // key z is child index 2
    entry([{ key: 'a' }], 'array', 2, 0), // key a is child index 0
  ]));
  // root + a-row + a's 2 + plain child1 + z-row + z's 2 + plain child... sizes: 1+1+2+1+1+2 = 8? root size 3: a(0) expanded, child1 plain, z(2) expanded
  assert.equal(m.totalRows, 1 + 1 + 2 + 1 + 1 + 2);
  assert.equal(m.childRowStart.get('a'), 2);
  assert.equal(m.childRowStart.get('z'), 6);
});

test('collapse removes the subtree rows', () => {
  const expanded = new Map([entry([], 'array', 10, 0), entry([{ index: 3 }], 'object', 4, 3)]);
  const before = buildModel(rootDesc, expanded);
  expanded.delete('[3]');
  const after = buildModel(rootDesc, expanded);
  assert.equal(after.totalRows, 11);
  assert.ok(before.totalRows > after.totalRows);
});

test('segmentAt out of range returns null', () => {
  const m = buildModel(rootDesc, new Map([entry([], 'array', 10, 0)]));
  assert.equal(segmentAt(m.segments, 11), null);
  assert.equal(rowIndexForPath(m, '[9]', 0), null); // parent not expanded
});

test('parentPathOf', () => {
  assert.equal(parentPathOf(parsePath('a[3].b')), 'a[3]');
  assert.equal(parentPathOf(parsePath('a')), '');
  assert.equal(parentPathOf([]), '');
});