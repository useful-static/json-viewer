// json.place share links: the document travels in the URL fragment (#data=),
// which browsers never send to a server. Payload is base64url of the UTF-8
// bytes, deflate-raw compressed when the platform offers CompressionStream.
// Marker: 'z' = deflated, 'r' = raw. Works in the browser and in Node 20.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function bytesToB64url(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i], b1 = bytes[i + 1], b2 = bytes[i + 2];
    out += B64[b0 >> 2];
    out += B64[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === undefined ? '' : B64[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === undefined ? '' : B64[b2 & 63];
  }
  return out;
}

export function b64urlToBytes(s) {
  const clean = s.replace(/[^A-Za-z0-9\-_]/g, '');
  const out = new Uint8Array(Math.floor(clean.length * 3 / 4));
  let o = 0, buf = 0, bits = 0;
  for (const ch of clean) {
    const v = B64.indexOf(ch);
    if (v < 0) continue;
    buf = (buf << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (buf >> bits) & 255; }
  }
  return out.subarray(0, o);
}

async function pipe(bytes, stream) {
  const cs = new CompressionStream(stream);
  const writer = cs.writable.getWriter();
  writer.write(bytes); writer.close();
  const chunks = [];
  const reader = cs.readable.getReader();
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); }
  let len = 0; for (const c of chunks) len += c.length;
  const out = new Uint8Array(len); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// (maxBytes: a link inflating past it is refused as it inflates -- a small
// link can hold a huge document)
async function unpipe(bytes, stream, maxBytes = Infinity) {
  const ds = new DecompressionStream(stream);
  const writer = ds.writable.getWriter();
  writer.write(bytes).catch(() => {}); writer.close().catch(() => {});
  const chunks = [];
  const reader = ds.readable.getReader();
  let len = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); len += value.length;
    if (len > maxBytes) { reader.cancel().catch(() => {}); throw new Error('the shared document is too large'); }
  }
  const out = new Uint8Array(len); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export async function encodeShare(text) {
  const bytes = new TextEncoder().encode(text);
  if (typeof CompressionStream === 'function') {
    try {
      const z = await pipe(bytes, 'deflate-raw');
      if (z.length < bytes.length) return 'z' + bytesToB64url(z);
    } catch { /* fall through to raw */ }
  }
  return 'r' + bytesToB64url(bytes);
}

// (maxBytes: the inflated UTF-8's limit -- the text's limit in chars, as UTF-8
// is never shorter: a link past it is refused as it inflates)
export async function decodeShare(payload, maxBytes = Infinity) {
  if (!payload) throw new Error('empty share payload');
  const marker = payload[0];
  const bytes = b64urlToBytes(payload.slice(1));
  let out;
  if (marker === 'z') {
    if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot decompress the share link');
    out = await unpipe(bytes, 'deflate-raw', maxBytes);
  } else if (marker === 'r') {
    out = bytes;
  } else {
    throw new Error('unrecognized share payload marker');
  }
  return new TextDecoder().decode(out);
}

// The fragment a link carries, and the soft cap past which sharing apps may
// truncate it (the page warns and offers a file instead).
export const SHARE_SOFT_CAP = 32 * 1024;

// a YAML document's link is #yaml= (it opens as YAML); JSON's #data=
export function shareUrl(base, payload, kind = 'json') {
  const u = new URL(base);
  u.hash = (kind === 'yaml' ? 'yaml=' : 'data=') + payload;
  return u.toString();
}

// -> { payload, kind } or null
export function readShareFragment(hash) {
  const m = /^#?(data|yaml)=(.+)$/.exec(hash || '');
  return m ? { payload: m[2], kind: m[1] === 'yaml' ? 'yaml' : 'json' } : null;
}