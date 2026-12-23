import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlFailText, localTarget } from '../js/url-fail.js';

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

test('a host whose redirect leads nowhere fetchable is no host that did not answer', async () => {
  const asked = [];
  const text = await urlFailText('https://files.example/redir', new TypeError('Failed to fetch'), env({
    fetch: async (u) => { asked.push(String(u)); if (u === 'https://files.example/') return {}; throw new TypeError('Failed to fetch'); },
  }));
  assert.match(text, /files\.example answers, but this address failed — the connection was dropped, or it redirected/);
  assert.equal(/answered with a redirect/.test(text), false);
  assert.ok(asked.includes('https://files.example/'));
});

test('a link at this device or its network is named; a public one, or this page on one, is not', () => {
  const pub = 'https://json.place/';
  for (const [u, host] of [
    ['http://localhost:8080/a.json', 'localhost:8080'], ['http://127.0.0.2/a', '127.0.0.2'], ['http://10.1.2.3/a', '10.1.2.3'],
    ['http://172.31.0.1/a', '172.31.0.1'], ['http://192.168.1.1/a', '192.168.1.1'], ['http://169.254.169.254/latest', '169.254.169.254'],
    ['http://[::1]/a', '[::1]'], ['http://[fd00::1]/a', '[fd00::1]'],
    ['http://[fe80::1]/a', '[fe80::1]'], ['http://[::ffff:127.0.0.1]/a', '[::ffff:7f00:1]'], ['http://2130706433/a', '127.0.0.1'],
    ['http://0x7f.1/a', '127.0.0.1'], ['http://printer.local/a', 'printer.local'], ['http://intranet/a', 'intranet'],
    ['http://router.home.arpa./a', 'router.home.arpa.'], ['http://api.localhost/a', 'api.localhost'],
    ['http://localhost.localdomain/a', 'localhost.localdomain'], ['http://localhost../a', 'localhost..'],
    ['http://[::7f00:1]/a', '[::7f00:1]'], ['http://[fec0::1]/a', '[fec0::1]'], ['http://[64:ff9b::a00:1]/a', '[64:ff9b::a00:1]'],
  ]) assert.equal(localTarget(u, pub), host, u);
  // (the shared CGNAT range, RFC 6598, by its first and last addresses as integers)
  for (const n of [0x64400000 + 1, 0x647fffff - 1]) assert.notEqual(localTarget(`http://${n}/a`, pub), null, String(n));
  for (const u of ['https://files.example/a.json', 'http://172.32.0.1/a', 'http://100.128.0.1/a', 'http://8.8.8.8/a', 'data:application/json,1', 'sample.json', 'not a url', 'http://[2001:db8::1]/a', 'http://[fc::1]/a', 'http://[fe8::1]/a', 'http://[64:ff9b::808:808]/a'])
    assert.equal(localTarget(u, pub), null, u);
  assert.equal(localTarget('http://localhost:8080/a.json', 'http://localhost:8000/'), null);
  assert.equal(localTarget('http://192.168.1.5/a.json', 'http://192.168.1.4:8000/'), null);
});

// (benchmarking, multicast, reserved and broadcast, SIIT and 6to4 forms of a private address: local too; a password not shown)
test('localTarget: more local forms; urlFailText masks a password', async () => {
  const p = 'https://json.place/';
  for (const u of ['http://198.18.0.1/x', 'http://224.0.0.1/x', 'http://255.255.255.255/x', 'http://[::ffff:0:7f00:1]/x', 'http://[2002:7f00:1::]/x']) assert.ok(localTarget(u, p), u);
  for (const u of ['http://8.8.8.8/x', 'http://[2002:808:808::]/x', 'https://example.com/x']) assert.equal(localTarget(u, p), null, u);
  const s = await urlFailText('http://user:pw@127.0.0.1:9/x.json', new Error('bad thing'), { location: { href: p } });
  assert.ok(!s.includes('pw@') && s.includes('user:…@'), s);
});
