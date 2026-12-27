import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesToB64url, b64urlToBytes, encodeShare, decodeShare, readShareFragment, shareUrl, secretHints } from '../js/share.js';

test('base64url round-trips arbitrary bytes', () => {
  for (const len of [0, 1, 2, 3, 4, 5, 100, 1000]) {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = (i * 37 + len) & 255;
    const back = b64urlToBytes(bytesToB64url(bytes));
    assert.deepEqual(Array.from(back), Array.from(bytes), 'len ' + len);
  }
});

test('share encode/decode round-trips text', async () => {
  const text = '{"a":1,"b":"héllo ✓","big":9001111111140993}';
  const payload = await encodeShare(text);
  assert.match(payload, /^[xw]/);
  assert.equal(await decodeShare(payload), text);
});

test('share compresses a repetitive document', async () => {
  const text = JSON.stringify({ rows: Array.from({ length: 200 }, () => ({ same: 'value' })) });
  const payload = await encodeShare(text);
  assert.equal(payload[0], 'x');
  assert.ok(payload.length < text.length);
  assert.equal(await decodeShare(payload), text);
});

test('a share link with one character changed is refused, not opened as other JSON', async () => {
  const text = JSON.stringify({ invoice: 1042, total: 1234.56, qty: 3 });
  const payload = await encodeShare(text);
  let opened = 0;
  for (let i = 1; i < payload.length; i++) {
    for (const c of 'AQgw09-_') {
      if (payload[i] === c) continue;
      const bad = payload.slice(0, i) + c + payload.slice(i + 1);
      try { const t = await decodeShare(bad); if (t !== text) opened++; } catch { /* refused */ }
    }
  }
  assert.equal(opened, 0);
});

test('readShareFragment and shareUrl', () => {
  assert.deepEqual(readShareFragment('#data=abc'), { payload: 'abc', kind: 'json', path: null });
  assert.deepEqual(readShareFragment('#yaml=abc'), { payload: 'abc', kind: 'yaml', path: null });
  assert.match(shareUrl('https://json.place/', 'zAB', 'yaml'), /#yaml=zAB$/);
  assert.equal(readShareFragment('#other=x'), null);
  assert.equal(readShareFragment(''), null);
  // (the query -- a ?src= address, a token in it -- is not carried)
  const u = shareUrl('https://json.place/?src=https%3A%2F%2Fh%2Fd.json%3Ftoken%3Ds', 'rAAA');
  assert.equal(u, 'https://json.place/#data=rAAA');
  // (the node's path in the fragment, not the query: the server never sees a key)
  const p = shareUrl('https://json.place/?path=' + encodeURIComponent('a["x@y"].b'), 'rAAA');
  assert.equal(new URL(p).search, '');
  assert.deepEqual(readShareFragment(new URL(p).hash), { payload: 'rAAA', kind: 'json', path: 'a["x@y"].b' });
});

test('decode rejects a bad marker', async () => {
  await assert.rejects(() => decodeShare('xAAA'));
});

test('decode refuses a link inflating past its limit, as it inflates', async () => {
  const p = await encodeShare('[' + ' '.repeat(4 * 1048576) + ']');
  await assert.rejects(() => decodeShare(p, 1048576), /too large/);
  assert.equal((await decodeShare(p)).length, 4 * 1048576 + 2);
});

test('a lone surrogate survives a link, and an old link still decodes', async () => {
  for (const t of ['{"a": "\ud800"}', '\udc00x\ud83d\ude00y\ud800', 'x'.repeat(500) + '\udfff']) assert.equal(await decodeShare(await encodeShare(t)), t);
  assert.match(await encodeShare('plain é 😀'), /^[xw]/); // (no lone surrogate: UTF-8, with its check)
});

test('encodeShare refuses a text whose link would pass its limit, as it deflates', async () => {
  let x = 1;
  const noisy = Array.from({ length: 300000 }, () => { x = (Math.imul(x, 48271) + 11) >>> 0; return String.fromCharCode(33 + (x >>> 24) % 90); }).join('');
  await assert.rejects(() => encodeShare(noisy, 50000), /too large to share/);
  const p = await encodeShare('{"a": 1}', 50000);
  assert.equal(await decodeShare(p), '{"a": 1}');
});

test('a share link keeps a U+FEFF: at the start, and after a lone surrogate', async () => {
  for (const t of ['\ufeff{"a": 1}', '{"a": "\ud800\ufeffx"}', '"\udc00\ufeff"', '\ufeff\ud800']) assert.equal(await decodeShare(await encodeShare(t)), t);
});

test('a share link is limited by its text\'s length in chars, not its UTF-8 bytes', async () => {
  const t = JSON.stringify('é'.repeat(300000)); // (600,002 UTF-8 bytes, 300,002 chars)
  const p = await encodeShare(t);
  assert.equal(await decodeShare(p, 300002), t);
  await assert.rejects(() => decodeShare(p, 300001), /too large/);
});

test('decodeShare: a damaged link is refused, not read wrong; white space in it dropped', async () => {
  const p = await encodeShare('{"a":1}');
  for (const junk of ['%2F', '&utm_source=chat', '!']) await assert.rejects(decodeShare(p + junk), /damaged/);
  assert.equal(await decodeShare(p.slice(0, 3) + '\n ' + p.slice(3)), '{"a":1}');
  // (a space pasted in, as the address bar keeps it: %20 -- location.hash is not decoded)
  assert.equal(await decodeShare(p.slice(0, 3) + '%20' + p.slice(3) + '%20'), '{"a":1}');
});

test('decodeShare: a link whose text is past the limit is refused as it inflates, by its chars', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const link = (buf) => 'z' + bytesToB64url(new Uint8Array(deflateRawSync(buf)));
  assert.equal((await decodeShare(link(Buffer.from('€'.repeat(1000))), 1000)).length, 1000);
  for (const buf of [Buffer.alloc(1001, 0x61), Buffer.from('€'.repeat(1001)), Buffer.alloc(1001, 0x80)])
    await assert.rejects(decodeShare(link(buf), 1000), /too large/);
});

test('a share link with letters percent-encoded reads as the same link', async () => {
  const text = '{"a": [1, 2, "wx-y_z"]}';
  const payload = await encodeShare(text);
  const enc = [...payload].map((c, i) => (i > 0 && i % 3 === 0 ? '%' + c.charCodeAt(0).toString(16).padStart(2, '0') : c)).join('');
  assert.equal(await decodeShare(enc), text);
  await assert.rejects(() => decodeShare(payload.slice(0, 5) + '%2F' + payload.slice(5)), /damaged/);
});

test('decodeShare: an older link (z, r) opens and is marked unchecked; damaged, or a new link with its marker changed, is said damaged', async () => {
  const { deflateRawSync } = await import('node:zlib');
  const text = '{"invoice": 1042, "to": "ACME"}';
  const z = 'z' + bytesToB64url(new Uint8Array(deflateRawSync(Buffer.from(text)))), r = 'r' + bytesToB64url(new TextEncoder().encode(text));
  for (const l of [z, r]) { const info = {}; assert.equal(await decodeShare(l, Infinity, info), text); assert.equal(info.unchecked, true); }
  const info = {}; await decodeShare(await encodeShare(text), Infinity, info); assert.equal(info.unchecked, undefined);
  // (a z link cut in its middle: the damaged message, not the browser's inflate error)
  await assert.rejects(decodeShare(z.slice(0, 9)), /the link is damaged/);
  // (a current link, its marker alone changed)
  const x = await encodeShare(text); assert.match(x, /^[xw]/);
  await assert.rejects(decodeShare('r' + x.slice(1)), /the link is damaged/);
  await assert.rejects(decodeShare('z' + x.slice(1)), /the link is damaged/);
  // (an r link whose first 4 bytes are by chance the check of the rest -- found by search -- opens: it is good UTF-8)
  // (a w link's marker changed to r whose check bytes are good UTF-8 -- one in twelve -- refused too)
  for (let k = 0; k < 400; k++) { const p = await encodeShare('{"k":' + k + '}'); if (p[0] === 'w') await assert.rejects(decodeShare('r' + p.slice(1)), /the link is damaged/); }
  const w = 'w' + x.slice(1); if (x[0] === 'w') await assert.rejects(decodeShare('r' + w.slice(1)), /the link is damaged/);
});


test('secretHints: shapes and token-like values named; names alone, labels and schemas not; linear', () => {
  assert.deepEqual(secretHints('{"api_key":"sk-live-abcdef1234567890","jwt":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc"}'), ['a JWT', '"api_key"']);
  assert.deepEqual(secretHints('{"accessToken":"ya29a0AfH6SMBxyz1234567"}'), ['"accessToken"']);
  assert.deepEqual(secretHints('auth:\n  client_secret: 9f8e7d6c5b4a3f2e1d0c\n'), ['"client_secret"']);
  assert.deepEqual(secretHints('{"k":"AKIAIOSFODNN7EXAMPLE"}'), ['an AWS access key']);
  assert.deepEqual(secretHints('env:\n  - name: DB_PASSWORD\n    value: S3cret!pw9xk\n'), ['"DB_PASSWORD"']);
  for (const [k, v] of [['spring.datasource.password', 'S3cret!pw9xk2Lq8'], ['Mail.ApiKey', '9f8e7d6c5b4a3f2e1d0c'], ['AUTH_TOKEN', '9f8e7d6c5b4a.3f2e1d0c9b8a']]) assert.deepEqual(secretHints(`- name: ${k}\n  value: ${v}\n`), [JSON.stringify(k)]);
  assert.deepEqual(secretHints('- name: AUTH_DOMAIN\n  value: dev-8x2k3j4a5.us.auth0.com\n'), []);
  assert.deepEqual(secretHints('- name: DB_PASSWORD\n  value: correct1.horse\n'), ['"DB_PASSWORD"']);
  assert.deepEqual(secretHints('- name: DB_PASSWORD\n  value: $(DB_PASSWORD_1)\n- name: AUTH_TOKEN\n  value: auth-service.prod1.svc.cluster.local\n'), []);
  assert.deepEqual(secretHints('{"name":"color","value":"a1b2c3d4e5f6a7b8c9"}'), []);
  assert.deepEqual(secretHints('{"db":"postgres://admin:hunter2@192.0.2.5/db"}'), ['a password in a URL']);
  for (const t of ['{"dependencies":{"cookie":"^0.5.0"}}', '{"properties":{"password":{"type":"string"}}}', '{"password":"Password"}', 'a: |\n  password: must be 8 chars\n', '{"token_url":"https://example.com/oauth2/token1234"}']) assert.deepEqual(secretHints(t), [], t);
  for (const t of ['"jwt_eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc"', '"%3DeyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc"', 'x eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.']) assert.deepEqual(secretHints(t), ['a JWT'], t);
  for (const t of ['hockeyJersey12345.eyJunkFood12345.v2', 'song.heyJude_remastered.eyJudeLyricsText.txt', 'version.eyJ1']) assert.deepEqual(secretHints(t), [], t);
  for (const k of ['basicAuth', 'oauth', 'homepage_token', 'tokenizer_secret']) assert.equal(secretHints(JSON.stringify({ [k]: 'Zx9kQ2mP8vL4nR7tAb' })).length, 1, k);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.deepEqual(secretHints(b64({ alg: 'HS256' }) + '.' + b64({ 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name': 'bob' }) + '.sig'), ['a JWT']);
  assert.deepEqual(secretHints(b64({ alg: 'HS256' }) + '.' + b64({ 'név': 'Ödön' }) + '.sig'), ['a JWT']);
  for (const k of ['authDomain', 'prevPageToken', 'nextpagetoken', 'nextToken', 'page_token', 'tokenizer_config', 'isAuth', 'max_tokens', 'max_new_tokens', 'token_ids']) assert.deepEqual(secretHints(JSON.stringify({ [k]: 'Zx9kQ2mP8vL4nR7tAb' })), [], k);
  const t0 = Date.now(); secretHints('a: |\n  ' + '-'.repeat(200000) + 'x\n'); secretHints(('eyJ'.repeat(341) + '.eyJhIjoxfQ').repeat(2000)); assert.ok(Date.now() - t0 < 1000);
  });

test('secretHints: a short password, escaped slashes, a key that names a secret', () => {
  const said = (s) => secretHints(s).length > 0;
  for (const s of ['{"password":"S3cret!pw9"}', '{"db":"postgres:\\/\\/user:hunter2abc@127.0.0.1\\/db"}', '{"password":"Xk29dk3kd93kd\\/k3k"}', '  password: hunter2x', '{"client_secret":"a1b2c3d4e5"}']) assert.equal(said(s), true, s);
  for (const s of ['secretName: app-db-credentials-v2', '{"secretVersion":"v2-abcdef0123456789"}', '{"credentialId":"abc123def456ghi789"}', '{"password":"Password"}', '{"token":"abc12345"}', '{"passwordPolicy":"min8chars1"}']) assert.equal(said(s), false, s);
});

test('secretHints: decoded values, placeholders, a name word as a word, existingSecret', () => {
  const said = (s) => secretHints(s).length > 0;
  for (const s of ['{"password": "Contrase\\u00f1a"}', '    DB2_PASSWORD: ${DB2_PASSWORD}', '  existingSecret: pg-auth-v2', '{"password_hasher":"argon2id"}', '{"password": "password123"}', '{"tokenSecretName": "gitlab-runner-token-v2"}']) assert.equal(said(s), false, s);
  for (const s of ['{"GOOGLE_API_KEY_ANDROID": "AIzaSyA1b2C3d4E5f6G7h8I9j0"}', '{"secret":"k\\u0041b9c8d7e6"}']) assert.equal(said(s), true, s);
});

test('secretHints: a secret with the word in it, a default in a placeholder, KEY=value; ID and URL keys not', () => {
  const said = (s) => secretHints(s).length > 0;
  for (const s of ['{"password":"MySecretPass99!"}', '{"password":"Password!2024x"}', '{"db_password":"prodSecret-8fK2x9Lq"}', '{"client_secret":"secret_4f9aK2mN8pQ1rT6v"}', '{"notion_token":"secret_4f9aK2mN8pQ1rT6v"}',
    'db_password: ${DB_PASSWORD:-Xk29dk3kd93k}', 'db_password: ${DB_PASSWORD:Xk29dk3kd93k}', '{"password":"${A}Xk29dk3kd93k${B}"}', '{"existingPassword":"Xk29dk3kd93k"}',
    '      - POSTGRES_PASSWORD=Xk29dk3kd93k', '{"Env":["PATH=/usr/bin","POSTGRES_PASSWORD=Xk29dk3kd93k"]}']) assert.equal(said(s), true, s);
  for (const k of ['secretARN', 'accessKeyID', 'secretID', 'apiKeyID', 'secretKeyID', 'credentialsURL', 'passwordURI', 'secretname', 'credentialsfile', 'passwordfile', 'secretNames', 'existingSecretKey']) assert.equal(said(JSON.stringify({ [k]: 'prod-db-creds-01' })), false, k);
  for (const s of ['db_password: ${DB_PASSWORD_2:-changeme}', 'db_password: ${DB_PASSWORD_2:-${OTHER_PASS_2}}', '{"password":"$DB_PASS_2024"}', '{"password":"${env:DB_PASSWORD_2}"}', '{"password":"${USER_1}:${PASS_2}"}', '{"password":"${{secrets.DB2_PASS}}"}',
    '      - POSTGRES_PASSWORD=${DB2_PASSWORD}', '      - POSTGRES_PASSWORD_FILE=/run/secrets/pg1', '{"password":"my_password_1"}']) assert.equal(said(s), false, s);
  const t0 = Date.now(); for (const v of ['$A_', '${A}_', '<a>_', '${A:-']) secretHints(('"password":"' + v.repeat(80) + '!",').repeat(200)); assert.ok(Date.now() - t0 < 1000);
});

test('secretHints: names, routes and references with "password" or "secret" in them are no secrets', () => {
  for (const [k, v] of [['password', '$db_password1'], ['password', 'var.db_password1'], ['secret', 'arn:aws:secretsmanager:us-east-1:123456789012:secret:db'], ['password', 'vault:secret/data/app1#password'], ['password', 'form.password.label2'], ['password', 'ERR_PASSWORD_001'], ['password', 'auth/invalid-password-1'], ['resetPassword', '/v1/reset-password'], ['password-hash', 'npm:password-hash@1.2.2'], ['secret-lib', 'file:../secret-lib2'], ['password', 'password-hash@1.2.2'], ['secret', 'aws-secretsmanager-us-east-1'], ['password', 'password.v1.2.3']]) assert.deepEqual(secretHints(JSON.stringify({ [k]: v })), [], v);
  assert.deepEqual(secretHints('environment:\n  - SECRET_KEY=${SECRET_KEY1:?must be set}\n'), []);
  for (const v of ['MyPassword-x9k2', 'Summer-Password-2024', 'secret-7fk29dk3kd93', 'password8842xk', 'my_secret_99812', 'company-password-123', 'summer-password-24', 'my_secret_password_12', 'my-secret-key-123', 'PASSWORD-ADMIN-99', 'admin:password:12', 'p@password@99', '$ecretPassword1', '/secret99', 'my.password.123', 'root/password1', 'company-password-v1', 'my_secret_v2', 'admin:password:v1', 'secretsmanager-password-12']) assert.equal(secretHints(JSON.stringify({ password: v })).length, 1, v);
});
