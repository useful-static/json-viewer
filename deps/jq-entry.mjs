// jq-web (jq 1.7, WASM) as one ES module for js/jq-worker.js: fetch-deps.sh
// esbuild-bundles it to vendor/jq.mjs, its wasm staged beside it as
// vendor/jq.wasm. Its default export is a promise of { raw, json }.
// (jq 1.7 keeps a number literal it passes through as written: a big integer
// or 1.10 is not rounded, as jq 1.6 -- jq-web 0.5 -- did.)
import jq from 'jq-web';
export default jq;
