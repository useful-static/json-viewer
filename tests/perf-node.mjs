// json.place M1.1 perf probe: the tree stays in the worker, so the main thread
// never clones it. Measures what actually crosses: the root descriptor at boot,
// a 64-child window per scroll, locate per selection (replaces the O(n) pathOf),
// binary-search atOffset per code click, the segment row model (replaces row
// materialization), plus worker-side parse/minify/search.
// Run: node --max-old-space-size=8192 tests/perf-node.mjs [maxMB]
import { parse } from '../js/json-parse.js';
import { descOf, childrenWindow, locate, atOffset } from '../js/tree-query.js';
import { buildModel } from '../js/tree-model.js';
import { minify } from '../js/format.js';
import { searchTree } from '../js/fuzzy.js';

const maxMB = Number(process.argv[2] || 50);
function makeDoc(targetBytes) {
  const row = '{"id":9001111111140993,"name":"item","tags":["a","b"],"ok":true,"when":null,"score":1.25e3}';
  const n = Math.max(1, Math.floor(targetBytes / (row.length + 1)));
  return '[' + Array.from({ length: n }, () => row).join(',') + ']';
}
const ms = (fn) => { const t = performance.now(); const v = fn(); return [performance.now() - t, v]; };

console.log('size_MB\tnodes\tparse_ms\tboot_desc_ms\twindow64_ms\tlocate_ms\tatOffset_ms\tmodel_ms\tsegments\tminify_ms\tsearch_ms');
for (const mb of [1, 10, 50]) {
  if (mb > maxMB) break;
  const text = makeDoc(mb * 1048576);
  const [parseMs, r] = ms(() => parse(text));
  if (!r.ok) { console.error('parse failed at ' + mb); process.exit(1); }
  const root = r.root;
  const n = root.size;
  const deepParts = [{ index: n - 1 }, { key: 'score' }];
  const deepNode = root.children[n - 1].children.find((c) => c.key === 'score').node;
  const [bootMs, rootDesc] = ms(() => structuredClone(descOf(root)));
  const [windowMs] = ms(() => childrenWindow(root, [], Math.max(0, n - 64), 64));
  const [locateMs] = ms(() => locate(root, deepParts));
  const [offsetMs] = ms(() => atOffset(root, deepNode.start));
  const expanded = new Map([['', { parts: [], path: '', type: 'array', size: n, index: 0, parentPath: null, desc: rootDesc }]]);
  const [modelMs, model] = ms(() => buildModel(rootDesc, expanded));
  const [minifyMs] = ms(() => minify(root));
  const [searchMs, hits] = ms(() => searchTree(root, 'score', { cap: 500 }));
  console.log([mb.toFixed(1), r.stats.nodes, parseMs.toFixed(0), bootMs.toFixed(2), windowMs.toFixed(2), locateMs.toFixed(2), offsetMs.toFixed(2), modelMs.toFixed(2), model.segments.length, minifyMs.toFixed(0), searchMs.toFixed(0)].join('\t'));
  if (!hits.length) { console.error('search found nothing'); process.exit(1); }
}