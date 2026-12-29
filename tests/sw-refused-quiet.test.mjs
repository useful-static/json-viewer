// the service worker with its cache refused: nothing left uncaught
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
test('a file not kept is no uncaught error', async () => {
  const on = {}, kept = [], no = async () => { throw new Error('Unexpected internal error.'); };
  const self = { addEventListener: (t, f) => { on[t] = f; }, location: new URL('https://example.com/sw.js'), clients: { matchAll: async () => [] } };
  const live = () => Object.defineProperty(new Response('live', { headers: { 'content-type': 'text/javascript' } }), 'type', { value: 'basic' });
  new Function('self', 'caches', 'fetch', src)(self, { open: no, match: no, keys: no, has: no, delete: no }, async () => live());
  let out; on.fetch({ request: { method: 'GET', url: 'https://example.com/js/main.js', mode: 'cors', cache: 'default' }, clientId: 'a', resultingClientId: '', respondWith: (p) => { out = p; }, waitUntil: (p) => kept.push(p) });
  // (the test's own handlers put on after: what is asked is that each promise ends well)
  assert.equal(await (await out).text(), 'live');
  assert.ok(kept.length > 0);
  for (const r of await Promise.allSettled(kept)) assert.equal(r.status, 'fulfilled');
});
