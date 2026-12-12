import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bytesToB64url, b64urlToBytes, encodeShare, decodeShare, readShareFragment, shareUrl } from '../js/share.js';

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
  assert.match(payload, /^[zr]/);
  assert.equal(await decodeShare(payload), text);
});

test('share compresses a repetitive document', async () => {
  const text = JSON.stringify({ rows: Array.from({ length: 200 }, () => ({ same: 'value' })) });
  const payload = await encodeShare(text);
  assert.equal(payload[0], 'z');
  assert.ok(payload.length < text.length);
  assert.equal(await decodeShare(payload), text);
});

test('readShareFragment and shareUrl', () => {
  assert.deepEqual(readShareFragment('#data=abc'), { payload: 'abc', kind: 'json' });
  assert.deepEqual(readShareFragment('#yaml=abc'), { payload: 'abc', kind: 'yaml' });
  assert.match(shareUrl('https://json.place/', 'zAB', 'yaml'), /#yaml=zAB$/);
  assert.equal(readShareFragment('#other=x'), null);
  assert.equal(readShareFragment(''), null);
  const u = shareUrl('https://json.place/?url=x', 'rAAA');
  assert.equal(u, 'https://json.place/?url=x#data=rAAA');
});

test('decode rejects a bad marker', async () => {
  await assert.rejects(() => decodeShare('xAAA'));
});

test('decode refuses a link inflating past its limit, as it inflates', async () => {
  const p = await encodeShare('[' + ' '.repeat(4 * 1048576) + ']');
  await assert.rejects(() => decodeShare(p, 1048576), /too large/);
  assert.equal((await decodeShare(p)).length, 4 * 1048576 + 2);
});
