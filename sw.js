// json.place offline install: the app's own files, kept so the viewer opens
// with no network and installs as an app. NETWORK FIRST — online, every file
// comes fresh from the server; the cache answers only when the network does
// not. A visitor's documents are never cached here: only the app.
// (every module of the app: one the page imports and the cache did not hold
// left the page dead offline -- 13 were missing; a test checks this list)
const APP = [
  './', 'index.html', 'theme.css', 'theme.js', 'switcher.css', 'switcher.js', 'css/style.css', 'favicon.svg', 'manifest.webmanifest',
  'js/busy.js', 'js/census.js', 'js/code-view.js', 'js/common-ends.js', 'js/compact-query.js',
  'js/csv-import.js', 'js/csv.js', 'js/diff.js', 'js/editor.js', 'js/fold.js', 'js/format.js', 'js/fuzzy.js',
  'js/graph-view.js', 'js/hint.js', 'js/iregexp.js', 'js/jq-worker.js', 'js/json-compact.js',
  'js/json-parse.js', 'js/jsonpath.js', 'js/limits.js', 'js/main.js', 'js/menus.js', 'js/path.js',
  'js/piece-text.js', 'js/preview.js', 'js/schema.js', 'js/share.js', 'js/shelf.js', 'js/table-view.js',
  'js/tall-scroll.js', 'js/tree-model.js', 'js/tree-query.js', 'js/tree-view.js', 'js/url-fail.js',
  'js/wasm-parse.js', 'js/worker.js', 'js/yaml-fast.js', 'js/yaml-helpers.js', 'js/yaml-piece-worker.js',
  'js/yaml.js',
];
// staged at deploy (fetch-deps.sh, build-wasm.sh): cached at install too, each
// on its own -- one not there does not stop the rest
const OPTIONAL = ['wasm/parse.wasm', 'vendor/codemirror.mjs', 'vendor/yaml.mjs', 'vendor/jq.mjs', 'vendor/jq.wasm', 'vendor/ajv2020.mjs', 'vendor/jsonrepair.mjs'];
const CACHE = 'jp-app-' + [...APP.join('\n')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP).then(() => Promise.all(OPTIONAL.map((f) => c.add(f).catch(() => {}))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const scope = new URL('./', self.location.href).pathname;
// The page, online, asks once per visit: every file kept is checked against
// the server (a revalidation: unchanged ones answer 304) and replaced when it
// changed -- a deploy that leaves sw.js as it was otherwise left the files
// not used since (Repair's library) of the old version beside the new ones.
self.addEventListener('message', (e) => {
  if (e.data !== 'refresh') return;
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    const keys = await c.keys();
    const urls = new Set([...APP, ...OPTIONAL].map((f) => new URL(f === './' ? 'index.html' : f, self.location.href).href));
    for (const k of keys) urls.add(k.url);
    await Promise.all([...urls].map(async (u) => {
      try { const res = await fetch(u, { cache: 'no-cache' }); if (res.ok) await c.put(u, res); } catch { /* (offline: kept as it is) */ }
    }));
  })());
});
function isApp(url) {
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scope)) return false;
  const p = url.pathname.slice(scope.length);
  // (vendor/: the YAML, editor, jq, Validate and Repair libraries, staged at
  // deploy -- kept once used, so they work offline too)
  return APP.includes(p || './') || /^js\/[\w.-]+\.js$/.test(p) || /^css\/[\w.-]+\.css$/.test(p) || /^(?:wasm|vendor)\/[\w.-]+\.(?:wasm|m?js)$/.test(p);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!isApp(url)) return; // ?src= fetches and everything else: the network alone
  e.respondWith((async () => {
    const p = url.pathname.slice(scope.length);
    const key = (p === '' || p.endsWith('.html')) ? new Request(new URL(p === '' ? 'index.html' : p, self.location.href)) : req;
    try {
      const res = await fetch(req);
      if (res.ok) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))); }
      return res;
    } catch (err) {
      const hit = await caches.match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});