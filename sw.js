// json.place offline install: the app's own files, kept so the viewer opens
// with no network and installs as an app. NETWORK FIRST — online, every file
// comes fresh from the server; the cache answers only when the network does
// not. A visitor's documents are never cached here: only the app.
// (every module of the app: one the page imports and the cache did not hold
// left the page dead offline -- 13 were missing; a test checks this list)
const APP = [
  './', 'index.html', 'theme.css', 'theme.js', 'switcher.css', 'switcher.js', 'css/style.css', 'favicon.svg', 'manifest.webmanifest',
  'js/boot-check.js', 'js/busy.js', 'js/caret-map.js', 'js/census.js', 'js/code-view.js', 'js/common-ends.js', 'js/compact-query.js',
  'js/csv-import.js', 'js/csv.js', 'js/diff.js', 'js/editor.js', 'js/fold.js', 'js/format.js', 'js/fuzzy.js', 'js/hidden.js',
  'js/graph-view.js', 'js/hint.js', 'js/iregexp.js', 'js/jq-worker.js', 'js/repair-worker.js', 'js/json-compact.js',
  'js/near-json.js', 'js/near-indent.js', 'js/repair-lines.js', 'js/json-wraps.js', 'js/json-around.js', 'js/repair-check.js',
  'js/json-parse.js', 'js/jsonl-lines.js', 'js/jsonpath.js', 'js/kept.js', 'js/keys.js', 'js/late-worker.js', 'js/lib-load.js', 'js/limits.js', 'js/main.js', 'js/menus.js', 'js/path.js',
  'js/piece-text.js', 'js/preview.js', 'js/schema.js', 'js/share.js', 'js/shelf.js', 'js/table-view.js',
  'js/tall-scroll.js', 'js/tree-model.js', 'js/tree-query.js', 'js/tree-view.js', 'js/url-fail.js',
  'js/validate-worker.js', 'js/wasm-parse.js', 'js/worker.js', 'js/yaml-fast.js', 'js/yaml-helpers.js', 'js/yaml-piece-worker.js',
  'js/yaml.js',
];
// staged at deploy (fetch-deps.sh, build-wasm.sh): cached at install too, each
// on its own -- one not there does not stop the rest
const OPTIONAL = ['help/index.html', 'help/open-url.html', 'help/share.html', 'help/view-json.html', 'help/yaml.html', 'llms.txt', 'wasm/parse.wasm', 'vendor/codemirror.mjs', 'vendor/yaml.mjs', 'vendor/jq.mjs', 'vendor/jq.wasm', 'vendor/ajv2020.mjs', 'vendor/jsonrepair.mjs'];
const CACHE = 'jp-app-' + [...APP.join('\n')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36);
// One deploy's files, all of them: the version (stamp-version.sh) asked
// before the first and after the last, and the page's own -- a deploy landing
// among them left a copy of two versions, which offline did not start.
// (not stamped, or not answered: not checked, as before)
const VERSION = /^[0-9a-f]{16}$/;
const liveVersion = async () => { try { const r = await fetch('./version.txt', { cache: 'no-store' }); const v = r.ok ? (await r.text()).trim() : ''; return VERSION.test(v) ? v : ''; } catch { return ''; } };
const pageVersion = async (res) => (/<meta name="jp-version" content="([0-9a-f]{16})">/.exec(await res.clone().text()) || [])[1] || '';
async function oneVersion(before, page) {
  if (before && (before !== await pageVersion(page) || before !== (await liveVersion() || before))) throw new Error('an update arrived meanwhile');
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    // (staged apart, then put in all at once: an install failing midway --
    // the page a 404 -- had already written the new modules over the kept
    // ones, the old page beside them: the same name when only sw.js changed)
    await caches.delete(CACHE + '~');
    // (not tried with no room for it -- the app is ~10.5 MB: a failed
    // install's caches, deleted, were still counted 85 s after, and the shelf
    // refused 7 bytes. 16 MiB free refused an update with 11.8 free that fit)
    const est = self.navigator && navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate().catch(() => null) : null;
    if (est && est.quota - est.usage < 11 * 1048576) throw new Error('no room to keep the app offline');
    const had = await caches.has(CACHE);
    const c = await caches.open(CACHE + '~');
    const before = await liveVersion();
    try {
    // (the page kept as index.html, from './': a host may answer index.html
    // with a redirect to '/', and a redirect is no page offline)
    // (each checked as kept: addAll took a web page answered for a script)
    await Promise.all(APP.filter((f) => f !== './' && f !== 'index.html').map(async (f) => {
      const res = await fetch(f);
      if (!keepable(res, f)) throw new Error(`${f} did not load`);
      await c.put(new URL(f, self.location.href).href, await plain(res));
    }));
    const page = await fetch('./', { cache: 'no-cache' });
    if (!keepable(page)) throw new Error('the page did not load');
    await c.put(PAGE, await plain(page));
    // (one the server will not give -- not staged, a 403, a 503 -- is left
    // out; the network failing fails the install, tried again next visit: it
    // activated with 49 of 62 files, the editor, jq and help missing offline
    // for good. A 503 failing it never installed at all)
    // (one failing -- a 500 -- keeps the copy an earlier install has: an
    // update with the editor's library answering 500 dropped it offline)
    await Promise.all(OPTIONAL.map(async (f) => {
      const key = keyOf(new URL(f, self.location.href));
      const res = await fetch(f);
      if (keepable(res, f)) { await c.put(key, await plain(res)); return; }
      if (res.status === 404 || res.status === 410) return;
      for (const name of await caches.keys()) { if (name === CACHE + '~' || !name.startsWith('jp-app-')) continue; /* (this app's caches only: another's file of that name broke the editor) */ const old = await (await caches.open(name)).match(key); if (old) { await c.put(key, old); return; } }
    }));
      await oneVersion(before, await c.match(PAGE));
      const live = await caches.open(CACHE);
      for (const k of await c.keys()) await live.put(k, await c.match(k));
    } catch (err) {
      // (a failed install -- the quota reached in the copy too -- leaves no
      // staging copy, nor a live one it began: a first install's two files
      // left in it filled a small quota, the shelf refused after)
      await caches.delete(CACHE + '~'); if (!had) await caches.delete(CACHE);
      throw err;
    }
    await caches.delete(CACHE + '~');
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('jp-app-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const scope = new URL('./', self.location.href).pathname;
const PAGE = new URL('index.html', self.location.href).href;
// (an error answer is not kept; a redirected one is kept as the page it
// ended at -- a redirect itself is no page offline: a host may answer
// index.html with '/', or help/x.html with help/x)
// (a web page answered for a script, a style, a library -- a host's "not found" page with 200, a captive
// portal: no copy of that file. Kept, it replaced the good copy, and jq "did not load" for good offline)
// (by the file asked for, and the one answered: a redirect to '/' ends at a page's address -- the script asked for was kept as that page)
const NOT_PAGE = /\.(?:m?js|css|wasm|json|svg|txt|webmanifest)$/i;
const wrongType = (res, asked) => { try { return /text\/html/i.test(res.headers.get('content-type') || '') && (NOT_PAGE.test(new URL(asked ?? res.url, self.location.href).pathname) || NOT_PAGE.test(new URL(res.url).pathname)); } catch { return false; } };
const keepable = (res, asked) => res.ok && res.status !== 206 && res.type === 'basic' && !wrongType(res, asked); // (a part -- a Range request's 206 -- no file: Cache.put threw on it, uncaught)
const plain = async (res) => (res.redirected ? new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers }) : res);
// (a file is kept once, by its path: a query -- ?v=2 -- made a copy each)
const keyOf = (url) => { let p = url.pathname.slice(scope.length);
  if (p === 'help' || p === 'help/') p = 'help/index.html'; else if (/^help\/[\w-]+$/.test(p)) p += '.html'; // (the help's links have no .html)
  return (p === '' || p.endsWith('.html')) ? new URL(p === '' ? 'index.html' : p, self.location.href).href : url.origin + url.pathname; };
// The page, online, asks once per visit: every file kept is checked against
// the server (a revalidation: unchanged ones answer 304) and replaced when it
// changed -- a deploy that leaves sw.js as it was otherwise left the files
// not used since (Repair's library) of the old version beside the new ones.
self.addEventListener('message', (e) => {
  // (the update note's Reload: see ASKED_MS; stay: that tab did not go)
  if (e.data === 'reload' || e.data === 'stay') { const id = e.source && e.source.id; if (e.data === 'reload') asked.set(id, Date.now()); else asked.delete(id); if (e.ports[0]) e.ports[0].postMessage(1); return; }
  if (e.data !== 'refresh') return;
  e.waitUntil((async () => {
    // (not while any open page is served from the kept copy -- the copy
    // replaced under it, its next files were the new version's: asked by
    // another tab online, a kept one's jq-worker.js came new under its old
    // main.js. Ids of tabs since closed not counted)
    { const kept = await keptSet();
      if (kept.size && (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).some((w) => kept.has(w.id))) return; }
    const c = await caches.open(CACHE);
    const keys = await c.keys();
    const urls = new Set([...APP, ...OPTIONAL].filter((f) => f !== './').map((f) => keyOf(new URL(f, self.location.href))));
    for (const k of keys) { const u = new URL(k.url); if (u.search || keyOf(u) !== k.url) await c.delete(k); else urls.add(k.url); } // (copies by query: dropped)
    // (all or none: one file not fetched -- the network gone midway -- and
    // none is replaced. Some new beside some old was a page of two versions
    // offline, a module of one importing another's)
    let fresh;
    const before = await liveVersion();
    try {
      fresh = await Promise.all([...urls].map(async (u) => {
        const res = await fetch(u === PAGE ? './' : u, { cache: 'no-cache' });
        // (a 404 for a file the app does not need -- an optional one not
        // staged, or one kept lazily that a deploy removed: its copy dropped.
        // It threw, and the offline copy stayed of the old deploy for good)
        if (!keepable(res, u)) { if ((res.status === 404 || (res.ok && wrongType(res, u))) && !APP.some((f) => f !== './' && keyOf(new URL(f, self.location.href)) === u)) return [u, null]; throw new Error(u); }
        return [u, new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers })]; // (read whole now: a body cut off midway failed its put, the ones before it put)
      }));
      await oneVersion(before, fresh.find(([u]) => u === PAGE)[1]);
    } catch { return; } // (offline, or a file failing: the cache as it was)
    // (a put failing -- the quota -- puts back the ones before it: 51 new
    // beside an old one, and every refresh after failing at the same file)
    // (only what changed is written, compared before the first put: this
    // worker ended among the puts -- the browser closed -- left a copy of two
    // versions that did not start offline, and all 77 files were put for the
    // few a deploy changes)
    const differs = async ([u, r]) => {
      const old = await c.match(u);
      if (!r || !old) return !!(r || old);
      if (['content-type', 'content-security-policy'].some((k) => old.headers.get(k) !== r.headers.get(k))) return true;
      const [a, b] = (await Promise.all([old.arrayBuffer(), r.clone().arrayBuffer()])).map((x) => new Uint8Array(x));
      return a.length !== b.length || a.some((x, i) => x !== b[i]);
    };
    const done = [];
    try {
      const changed = [];
      for (const f of fresh) if (await differs(f)) changed.push(f);
      for (const [u, r] of changed) { const old = await c.match(u); done.push([u, old ? new Response(await old.blob(), { status: old.status, statusText: old.statusText, headers: old.headers }) : null]); if (r) await c.put(u, r); else await c.delete(u); }
    } catch {
      for (const [u, old] of done.reverse()) { try { if (old) await c.put(u, old); else await c.delete(u); } catch { /* (as far as it goes) */ } }
    }
  })());
});
function isApp(url) {
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scope)) return false;
  const p = url.pathname.slice(scope.length);
  // (vendor/: the YAML, editor, jq, Validate and Repair libraries, staged at
  // deploy -- kept once used, so they work offline too)
  return APP.includes(p || './') || OPTIONAL.includes(p) || /^help(?:\/(?:[\w-]+(?:\.html)?)?)?$/.test(p) || /^js\/[\w.-]+\.js$/.test(p) || /^css\/[\w.-]+\.css$/.test(p) || /^(?:wasm|vendor)\/[\w.-]+\.(?:wasm|m?js)$/.test(p);
}

// A kept file given to a page that came from the network: the page told of
// which version it is, and says so when that is not its own (js/main.js) --
// a new page ran the old main.js, its new button dead, nothing said.
// (a worker's file: the page that started it told, a worker shows nothing. Not known -- this worker stopped since, or a
// worker's own worker -- every page, as unsure: one of an older version, its own files all there, says nothing)
const ownerOf = new Map(); // (a worker: the page, or worker, that started it)
async function tellKept(id) {
  try { const page = await (await caches.open(CACHE)).match(PAGE), v = page && await pageVersion(page), all = v ? await self.clients.matchAll({ type: 'window' }) : []; let at = id; while (ownerOf.has(at)) at = ownerOf.get(at); const own = all.filter((w) => w.id === at); for (const w of own.length ? own : all) w.postMessage({ keptVersion: v, unsure: !own.length && all.length > 1 }); } catch { /* (not told, as before) */ }
}
const WAIT_MS = 4000;
// (the update note's Reload, on a line whose page takes longer than WAIT_MS:
// the kept, old copy each time, the note again, and the copy not refreshed
// under it -- the new version never came. That one reload waits longer)
const ASKED_MS = 30000;
const asked = new Map(); // (by tab: two pressed at once were one, the second given the old copy)
// (Back, on a network that hangs: the kept copy sooner -- it was at once, from the browser's own cache)
const BACK_MS = 1500;
// The pages served from the kept copy (and the workers they start): their
// files from it too. Written down (KEPT), not held only here: the worker
// stopped when idle, as browsers stop it, forgot them, and the page's next
// files came from the network, another version. Ended pages dropped as one
// is added.
const KEPT = 'jp-kept';
let keptP = null;
const keptSet = () => (keptP ??= (async () => { try { const r = await (await caches.open(KEPT)).match('/__kept'); return new Set(r ? await r.json() : []); } catch { return new Set(); } })());
async function keepClient(id) {
  if (!id) return;
  const s = await keptSet(); s.add(id);
  try {
    const live = new Set((await self.clients.matchAll({ includeUncontrolled: true, type: 'all' })).map((c) => c.id));
    for (const x of s) if (x !== id && !live.has(x)) s.delete(x);
    await (await caches.open(KEPT)).put('/__kept', new Response(JSON.stringify([...s])));
  } catch { /* (kept here, as before) */ }
}
async function allKept() {
  const s = await keptSet(); const w = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); // (a Shift+Reload tab too: not served by this worker, it is no kept one)
  const app = w.filter((c) => { try { const u = new URL(c.url); return isApp(u) && keyOf(u) === PAGE; } catch { return false; } }); // (the app's page: a help page starts no worker either; a srcdoc frame or a same-origin text file is none -- served by the network, they held a kept tab's Validate 12 s)
  return app.length > 0 && app.every((c) => s.has(c.id));
}
// (the kept copy of a file, or none -- the browser refusing its cache, a damaged one's "Unexpected internal error", is none:
// thrown, it ended every page in "This site can't be reached" with the server up, a reload too)
const copyOf = async (key) => { try { return await (await caches.open(CACHE)).match(key, { ignoreSearch: true }); } catch { return undefined; } };
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!isApp(url)) return; // ?src= fetches and everything else: the network alone
  e.respondWith((async () => {
    const key = keyOf(url);
    try {
      // (a network that takes the connection and never answers -- a hotel's,
      // a train's: the page, after WAIT_MS, from the kept copy, and every
      // file that page asks for from the same copy -- one version, all of it.
      // A page from the network waits for its files from the network: a
      // late file from the copy mixed an old module into a new page, after
      // a deploy, and it did not start)
      const nav = req.mode === 'navigate';
      if (!nav && e.clientId && e.resultingClientId) ownerOf.set(e.resultingClientId, e.clientId);
      // (a worker such a page starts -- jq's, the parser's: its own files from the copy too)
      // (a worker started by a worker -- Validate's: Chromium gives its own files no clientId. From the copy when
      // every open page is: on a hung network Validate waited 52 s for lib-load.js, saying nothing)
      if (!nav && !e.clientId && (await keptSet()).size && await allKept()) { const hit = await copyOf(key); if (hit) return hit; }
      if (!nav && e.clientId && (await keptSet()).has(e.clientId)) { if (e.resultingClientId) await keepClient(e.resultingClientId); const hit = await copyOf(key); if (hit) return hit; }
      // (Back, a tab reopened: the browser asks its own cache, however old
      // ('force-cache') -- the page of /?src=… there from before a deploy, its
      // modules, another address's too, from after it: it did not start. The
      // server asked, as on any other visit)
      const old = req.cache === 'force-cache';
      const net = !old ? fetch(req) : nav ? fetch(new Request(req.url, { cache: 'no-cache', redirect: 'manual', credentials: 'include' }))
        : fetch(req, { cache: 'no-cache' });
      let res = null;
      if (nav) {
        const kept = copyOf(key);
        let timer;
        let ms = old ? BACK_MS : WAIT_MS; for (const [id, t] of asked) { asked.delete(id); if (Date.now() - t < 60000) { ms = ASKED_MS; break; } } // (one page load for each: which tab's is not told)
        res = await Promise.race([net, new Promise((r) => { timer = setTimeout(() => r(null), ms); })]);
        clearTimeout(timer);
        if (res === null) { const hit = await kept; if (hit) { await keepClient(e.resultingClientId); e.waitUntil(net.then(() => {}, () => {})); return hit; } }
      }
      if (res === null) res = await net;
      // (kept only when the cache has none: a file replaced as the page used
      // it left the offline copy of two versions -- the refresh replaces them,
      // all or none)
      if (keepable(res, req.url)) { const copy = res.clone(); e.waitUntil(caches.open(CACHE).then(async (c) => { if (!(await c.match(key))) await c.put(key, await plain(copy)); }).catch(() => {})); } // (not kept: the cache refused, no room -- an uncaught error in the worker's console for each file)
      // (an error answer -- a 5xx, a captive portal, a deploy missing a
      // module: the kept copy, as with no network; the server's "down" was
      // the page, and one module's 404 left the app dead online)
      else if (res.status >= 500 || res.status === 404 || wrongType(res, req.url)) { const hit = await copyOf(key); /* (the live copy only, never an install's staging) */ if (hit) { if (nav) await keepClient(e.resultingClientId); else e.waitUntil(tellKept(e.clientId)); return hit; } }
      return res;
    } catch (err) {
      const hit = await copyOf(key); /* (the live copy only, never an install's staging) */
      // (its files from the copy too, as after WAIT_MS: opened offline, the network back with a deploy, its jq-worker.js came new under its old main.js)
      if (hit && req.mode === 'navigate') await keepClient(e.resultingClientId);
      if (hit) { if (req.mode !== 'navigate') e.waitUntil(tellKept(e.clientId)); return hit; }
      // (a help page not kept, offline: the help index -- the browser's network-error page was all there was)
      if (req.mode === 'navigate' && /\/help\//.test(new URL(req.url).pathname)) { const idx = await copyOf(keyOf(new URL('help/index.html', self.location.href))); if (idx) return idx; }
      return Response.error(); // (the page's own fetch fails as before; rethrown, an uncaught TypeError in the worker's console each time)
    }
  })());
});