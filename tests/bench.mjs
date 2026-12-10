// json.parse size probe: parse() time and node count for generated documents.
// Run: node tests/bench.mjs [maxMB]. Reports the measured parse ceiling; the
// browser's virtualized render is exercised by tests/browser-smoke.sh.
import { parse } from '../js/json-parse.js';

const maxMB = Number(process.argv[2] || 50);
function makeDoc(targetBytes) {
  const rows = [];
  const row = '{"id":9001111111140993,"name":"item","tags":["a","b"],"ok":true,"when":null,"score":1.25e3}';
  const per = row.length + 1;
  const n = Math.max(1, Math.floor(targetBytes / per));
  for (let i = 0; i < n; i++) rows.push(row);
  return '[' + rows.join(',') + ']';
}

console.log('size_MB\tparse_ms\tnodes\tMB_per_s');
for (const mb of [1, 5, 10, 25, 50]) {
  if (mb > maxMB) break;
  const text = makeDoc(mb * 1048576);
  const t0 = performance.now();
  const r = parse(text);
  const ms = performance.now() - t0;
  console.log(`${(text.length / 1048576).toFixed(1)}\t${ms.toFixed(0)}\t${r.stats.nodes}\t${(text.length / 1048576 / (ms / 1000)).toFixed(1)}`);
  if (!r.ok) { console.error('parse failed at ' + mb + ' MB'); process.exit(1); }
}