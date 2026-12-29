// the service worker with its cache refused by the browser: the network's page all the same
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
async function answer(path, mode, net) {
  const on = {}, no = async () => { throw new Error('Unexpected internal error.'); };
  const self = { addEventListener: (t, f) => { on[t] = f; }, location: new URL('https://example.com/sw.js'), clients: { matchAll: async () => [] } };
  new Function('self', 'caches', 'fetch', src)(self, { open: no, match: no, keys: no, has: no, delete: no }, net);
  let out; on.fetch({ request: { method: 'GET', url: 'https://example.com/' + path, mode, cache: 'default' }, clientId: '', resultingClientId: 'a', respondWith: (p) => { out = p; }, waitUntil: (p) => { p.catch(() => {}); } });
  return out;
}
test('the cache refused: the page, a help page and a module from the network', async () => {
  for (const [p, mode] of [['', 'navigate'], ['help/yaml', 'navigate'], ['js/main.js', 'cors']]) assert.equal(await (await answer(p, mode, async () => new Response('live'))).text(), 'live', p);
});
test('the cache refused and no network: an error, not a throw', async () => {
  for (const p of ['', 'help/yaml']) assert.equal((await answer(p, 'navigate', async () => { throw new TypeError('no network'); })).type, 'error', p);
});
