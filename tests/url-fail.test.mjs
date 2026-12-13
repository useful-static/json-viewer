import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlFailText } from '../js/url-fail.js';

const page = { href: 'https://json.place/', origin: 'https://json.place' };

function env({ onLine = true, isolated = false, fetch: fetchFn = async () => ({}) } = {}) {
  return { location: page, navigator: { onLine }, crossOriginIsolated: isolated, fetch: fetchFn, AbortSignal };
}

test('a host that answers without CORS is a warning, and one that does not answer is not', async () => {
  const blocked = await urlFailText('https://files.example/data.json', new TypeError('Failed to fetch'), env());
  assert.match(blocked, /^Warning: files\.example answered but would not let this page read the file/);
  assert.match(blocked, /no CORS: it — or an address it redirected to — must send Access-Control-Allow-Origin/);
  assert.match(blocked, /Download the file and drop it here\.$/);
  const down = await urlFailText('http://127.0.0.1:9/data.json', new TypeError('Failed to fetch'), env({
    fetch: async () => { throw new TypeError('Failed to fetch'); },
  }));
  assert.match(down, /127\.0\.0\.1:9 did not answer/);
  assert.equal(down.includes('CORS'), false);
  assert.equal(down.includes('Warning'), false);
});

test('an isolated page names CORS, a missing file, and no answer together', async () => {
  let probed = false;
  const text = await urlFailText('https://files.example/data.json', new TypeError('Failed to fetch'), env({
    isolated: true,
    fetch: async () => { probed = true; return {}; },
  }));
  assert.equal(probed, false);
  assert.match(text, /Warning:/);
  assert.match(text, /not there/);
  assert.match(text, /no CORS: files\.example must send Access-Control-Allow-Origin/);
  assert.match(text, /does not say which/);
});

test('a readable HTTP error, offline, and this site are not CORS warnings', async () => {
  const http = await urlFailText('https://files.example/missing.json', new Error('HTTP 404'), env());
  assert.equal(http, 'could not fetch https://files.example/missing.json: HTTP 404');
  assert.equal(http.includes('CORS'), false);
  const off = await urlFailText('https://files.example/a.json', new TypeError('Failed to fetch'), env({ onLine: false }));
  assert.match(off, /this device is offline/);
  assert.equal(off.includes('CORS'), false);
  const own = await urlFailText('sample.json', new TypeError('Failed to fetch'), env());
  assert.match(own, /this site did not answer/);
  assert.equal(own.includes('CORS'), false);
});

test('a file: or data: link is no site that did not answer', async () => {
  const { urlFailText } = await import('../js/url-fail.js');
  const env = { location: new URL('https://json.place/'), navigator: { onLine: true } };
  assert.match(await urlFailText('file:///x.json', new Error('Failed to fetch'), env), /cannot read files by a file: link/);
  assert.match(await urlFailText('data:application/json,1', new Error('Failed to fetch'), env), /would not read this data: link/);
});
