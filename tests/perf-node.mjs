// json.place Node perf probe: the component costs behind browser interactivity
// on a large document — parse, structuredClone (the worker->main transfer),
// pathOf / nodeAtOffset (per-selection lookups), format, search, and a
// simulation of tree-view's row materialization with the root expanded.
// Run: node --max-old-space-size=8192 tests/perf-node.mjs [maxMB]
import { parse, nodeAtOffset } from '../js/json-parse.js';
import { pathOf } from '../js/path.js';
import { minify } from '../js/format.js';
import { searchTree } from '../js/fuzzy.js';

const maxMB = Number(process.argv[2] || 50);
function makeDoc(targetBytes) {
  const row = '{"id":9001111111140993,"name":"item","tags":["a","b"],"ok":true,"when":null,"score":1.25e3}';
  const n = Math.max(1, Math.floor(targetBytes / (row.length + 1)));
  return '[' + Array.from({ length: n }, () => row).join(',') + ']';
}
const ms = (fn) => { const t = performance.now(); const v = fn(); return [performance.now() - t, v]; };

// mirrors tree-view.js flatten() for the root-expanded state: one row per
// root child, each building its path string and a spread parts array.
function flattenSim(root) {
  const rows = [];
  const parts = [];
  const fmt = (p) => p.map((x) => x.index !== undefined ? `[${x.index}]` : x.key).join('.');
  rows.push({ node: root, depth: 0, path: '' });
  if (root.type === 'array') {
    for (let i = 0; i < root.children.length; i++) {
      const p = [...parts, { index: i }];
      rows.push({ node: root.children[i], depth: 1, path: fmt(p) });
    }
  }
  return rows;
}

console.log('size_MB\tnodes\tparse_ms\tclone_ms\tpathOf_ms\tnodeAtOffset_ms\tminify_ms\tsearch_ms\tflatten_rows\tflatten_ms');
for (const mb of [1, 10, 50]) {
  if (mb > maxMB) break;
  const text = makeDoc(mb * 1048576);
  const [parseMs, r] = ms(() => parse(text));
  if (!r.ok) { console.error('parse failed at ' + mb); process.exit(1); }
  const root = r.root;
  const last = root.children[root.children.length - 1];
  const deep = last.children[last.children.length - 1].node; // a late leaf: worst case for pathOf
  const lateOffset = deep.start;
  const [cloneMs, copy] = ms(() => structuredClone(root));
  const [pathMs] = ms(() => pathOf(copy, copy.children[copy.children.length - 1].children[0].node));
  const [offsetMs] = ms(() => nodeAtOffset(copy, lateOffset));
  const [minifyMs] = ms(() => minify(root));
  const [searchMs, hits] = ms(() => searchTree(root, 'score', { cap: 500 }));
  const [flatMs, rows] = ms(() => flattenSim(root));
  console.log([mb.toFixed(1), r.stats.nodes, parseMs.toFixed(0), cloneMs.toFixed(0), pathMs.toFixed(1), offsetMs.toFixed(1), minifyMs.toFixed(0), searchMs.toFixed(0), rows.length, flatMs.toFixed(0)].join('\t'));
  if (!hits.length) { console.error('search found nothing'); process.exit(1); }
}