// Generates large JSON documents for the perf probes into tests/perf-data/
// (gitignored). Run: node tests/gen-doc.mjs [sizes...]  (default 1 10 50, MB)
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'perf-data');
mkdirSync(out, { recursive: true });
const sizes = process.argv.slice(2).map(Number);
for (const mb of sizes.length ? sizes : [1, 10, 50]) {
  const row = '{"id":9001111111140993,"name":"item","tags":["a","b"],"ok":true,"when":null,"score":1.25e3}';
  const n = Math.max(1, Math.floor(mb * 1048576 / (row.length + 2)));
  const text = '[\n' + Array.from({ length: n }, () => row).join(',\n') + '\n]';
  writeFileSync(join(out, `${mb}mb.json`), text);
  console.log(`${mb}mb.json\t${text.length} bytes\t${n} rows`);
}