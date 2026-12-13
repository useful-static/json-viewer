// json.place offline install: the app's own files, kept so the viewer opens
// with no network and installs as an app. NETWORK FIRST — online, every file
// comes fresh from the server; the cache answers only when the network does
// not. A visitor's documents are never cached here: only the app.
const APP = [
  './', 'index.html', 'theme.css', 'theme.js', 'switcher.css', 'switcher.js', 'css/style.css', 'favicon.svg', 'manifest.webmanifest',
  'js/main.js', 'js/url-fail.js', 'js/json-parse.js', 'js/format.js', 'js/path.js', 'js/fuzzy.js',
  'js/share.js', 'js/worker.js', 'js/tree-view.js', 'js/code-view.js', 'js/tall-scroll.js', 'js/fold.js', 'js/menus.js',
  'js/json-compact.js', 'js/compact-query.js', 'js/jq-worker.js', 'js/csv-import.js',
];
const CACHE = 'jp-app-' + [...APP.join('\n')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36);

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const scope = new URL('./', self.location.href).pathname;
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