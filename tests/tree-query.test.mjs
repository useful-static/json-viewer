import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { descOf, childrenWindow, locate, atOffset } from '../js/tree-query.js';
import { parsePath, formatPath } from '../js/path.js';

const doc = '{"name":"alice","items":[{"id":1,"tag":"x"},{"id":22,"tag":"yy"}],"big":9001111111140993,"ok":true,"nil":null}';
const r = parse(doc);

test('descOf carries range, size and capped preview', () => {
  const root = descOf(r.root);
  assert.equal(root.type, 'object');
  assert.equal(root.size, 5);
  assert.equal(root.start, 0);
  assert.equal(root.end, doc.length);
  const long = parse('{"s":"' + 'x'.repeat(500) + '"}');
  const d = descOf(long.root.children[0].node);
  assert.equal(d.len, 500);
  assert.ok(d.preview.length <= 201);
  assert.equal(descOf(parse('42').root).preview, '42');
});

test('childrenWindow windows objects and arrays', () => {
  const w = childrenWindow(r.root, parsePath('items'), 1, 1);
  assert.equal(w.total, 2);
  assert.equal(w.items.length, 1);
  assert.equal(w.items[0].index, 1);
  assert.equal(w.items[0].desc.type, 'object');
  const o = childrenWindow(r.root, [], 0, 2);
  assert.equal(o.total, 5);
  assert.deepEqual(o.items.map((i) => i.key), ['name', 'items']);
  const clamp = childrenWindow(r.root, parsePath('items'), 1, 99);
  assert.equal(clamp.items.length, 1);
  assert.deepEqual(childrenWindow(r.root, parsePath('name'), 0, 5), { total: 0, items: [] });
});

test('locate returns ancestors with indices and sizes', () => {
  const loc = locate(r.root, parsePath('items[1].id'));
  assert.equal(loc.desc.preview, '22');
  assert.equal(loc.index, 0);
  assert.deepEqual(loc.ancestors.map((a) => a.path), ['', 'items', 'items[1]']);
  assert.equal(loc.ancestors[0].index, 1); // items is child 1 of root
  assert.equal(loc.ancestors[1].index, 1); // items[1]
  assert.equal(loc.ancestors[1].size, 2);
  assert.equal(loc.ancestors[2].index, 0); // id is child 0 of items[1]
  assert.equal(loc.ancestors[2].size, 2);
  const rootLoc = locate(r.root, []);
  assert.equal(rootLoc.ancestors.length, 0);
  assert.equal(locate(r.root, parsePath('items[9]')), null);
  assert.equal(locate(r.root, parsePath('nope')), null);
});

// independent linear reference for the offset lookup
function linearAt(root, offset) {
  if (!root || offset < root.start || offset > root.end) return null;
  let node = root; const parts = [];
  for (;;) {
    if (node.type === 'object') {
      let found = null;
      for (const c of node.children) {
        if ((offset >= c.node.start && offset <= c.node.end) || (offset >= c.keyStart && offset < c.keyEnd)) { found = c; break; }
      }
      if (!found) return { parts, node };
      parts.push({ key: found.key ?? '' }); node = found.node;
    } else if (node.type === 'array') {
      let idx = -1;
      for (let i = 0; i < node.children.length; i++) if (offset >= node.children[i].start && offset <= node.children[i].end) { idx = i; break; } // (a caret just after a value is at it)
      if (idx < 0) return { parts, node };
      parts.push({ index: idx }); node = node.children[idx];
    } else return { parts, node };
  }
}

test('atOffset binary search matches the linear reference at every offset', () => {
  for (let off = 0; off <= doc.length; off++) {
    const lin = linearAt(r.root, off);
    const bin = atOffset(r.root, off);
    if (lin === null) { assert.equal(bin, null, 'off ' + off); continue; }
    assert.equal(bin.desc.start, lin.node.start, 'start off ' + off);
    assert.equal(bin.desc.end, lin.node.end, 'end off ' + off);
    assert.equal(formatPath(bin.parts), formatPath(lin.parts), 'path off ' + off);
  }
  assert.equal(atOffset(r.root, -1), null);
  assert.equal(atOffset(r.root, doc.length + 1), null);
});

test('atOffset on a wide array is logarithmic and correct at the far end', () => {
  const wide = parse('[' + Array.from({ length: 20000 }, (_, i) => `{"i":${i}}`).join(',') + ']');
  const last = wide.root.children[19999];
  const hit = atOffset(wide.root, last.children[0].node.start);
  assert.equal(formatPath(hit.parts), '[19999].i');
});
test('table cells: a repeated key shows its last member, in both trees', async () => {
  const { tableWindow } = await import('../js/tree-query.js');
  const { tableWindowC } = await import('../js/compact-query.js');
  const { parseCompact } = await import('../js/json-compact.js');
  const { parse } = await import('../js/json-parse.js');
  const t = '[{"a": 1, "a": 2}]';
  assert.deepEqual(tableWindow(parse(t).root, [], 0, 10).rows, [['2']]);
  assert.deepEqual(tableWindowC(parseCompact(t), [], 0, 10).rows, [['2']]);
});
