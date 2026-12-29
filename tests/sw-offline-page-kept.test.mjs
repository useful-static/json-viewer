// a page opened from the kept copy -- no network, or the server down: its later files from that copy, though the server is back with another version
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
for (const [name, down] of [['no network', async () => { throw new TypeError('no network'); }], ['the server down', async () => new Response('down', { status: 503 })]]) {
  test(name, async () => {
    const on = {}, stores = new Map(); let net = down;
    const cache = (n) => { if (!stores.has(n)) stores.set(n, new Map()); const m = stores.get(n), k = (q) => String(q.url || q); return { match: async (q) => { const r = m.get(k(q)); return r && r.clone(); }, put: async (q, r) => { m.set(k(q), r); }, keys: async () => [], delete: async (q) => m.delete(k(q)) }; };
    const caches = { open: async (n) => { const c = cache(n); if (n.startsWith('jp-app-')) { await c.put('https://example.com/index.html', new Response('old page')); await c.put('https://example.com/js/jq-worker.js', new Response('old worker')); } return c; }, keys: async () => [...stores.keys()] };
    const self = { addEventListener: (t, f) => { on[t] = f; }, location: new URL('https://example.com/sw.js'), clients: { matchAll: async () => [{ id: 'a', url: 'https://example.com/', postMessage() {} }] } };
    new Function('self', 'caches', 'fetch', src)(self, caches, (...a) => net(...a));
    const ask = async (path, mode, clientId, resultingClientId) => { let out; on.fetch({ request: { method: 'GET', url: 'https://example.com/' + path, mode, cache: 'default' }, clientId, resultingClientId, respondWith: (p) => { out = p; }, waitUntil: (p) => { p.catch(() => {}); } }); return (await out).text(); };
    assert.equal(await ask('', 'navigate', '', 'a'), 'old page');
    net = async () => new Response('new');
    assert.equal(await ask('js/jq-worker.js', 'cors', 'a', 'w'), 'old worker');
    assert.equal(await ask('', 'navigate', 'a', 'b'), 'new'); // (a reload: the new version)
  });
}
