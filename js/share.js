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

// (maxOut: past it, null -- the text goes in slices, so a text whose link
// would be too large stops there, not after the whole text is deflated)
const SLICE = 256 * 1024;
async function pipe(bytes, stream, maxOut = Infinity) {
  const cs = new CompressionStream(stream);
  const writer = cs.writable.getWriter();
  const chunks = [];
  let len = 0, over = false;
  const reading = (async () => {
    const reader = cs.readable.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value); len += value.length;
      if (len > maxOut) { over = true; reader.cancel().catch(() => {}); break; }
    }
  })();
  for (let i = 0; i < bytes.length && !over; i += SLICE) await writer.write(bytes.subarray(i, i + SLICE)).catch(() => {});
  if (!over) writer.close().catch(() => {}); else writer.abort().catch(() => {});
  await reading;
  if (over) return null;
  const out = new Uint8Array(len); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// (maxBytes: a link inflating past it is refused as it inflates -- a small
// link can hold a huge document; maxChars: one whose text is surely longer,
// counted as it inflates -- each byte that starts a UTF-8 / WTF-8 sequence is
// at least one char, and so is each continuation byte past three in a row,
// which no sequence has: a char of its own once decoded)
async function unpipe(bytes, stream, maxBytes = Infinity, maxChars = Infinity) {
  const ds = new DecompressionStream(stream);
  const writer = ds.writable.getWriter();
  writer.write(bytes).catch(() => {}); writer.close().catch(() => {});
  const chunks = [];
  const reader = ds.readable.getReader();
  let len = 0, chars = 0, run = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); len += value.length;
    if (maxChars < Infinity) for (let i = 0; i < value.length; i++) {
      if ((value[i] & 0xc0) !== 0x80) { chars++; run = 0; } else if (++run > 3) chars++;
    }
    if (len > maxBytes || chars > maxChars) { reader.cancel().catch(() => {}); throw new Error('the shared document is too large'); }
  }
  const out = new Uint8Array(len); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// A text with a lone surrogate (a pasted one: UTF-8 has no form for it, and
// TextEncoder writes U+FFFD) goes as WTF-8 -- each lone surrogate its own 3
// bytes, ED A0-BF xx, which valid UTF-8 never holds -- marked Z / R, not z / r
const LONE_SRC = '[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]';
const LONE = new RegExp(LONE_SRC, 'g'), HAS_LONE = new RegExp(LONE_SRC);
function wtf8(text) {
  const enc = new TextEncoder(), parts = [];
  let at = 0, len = 0;
  for (const m of text.matchAll(LONE)) {
    const b = enc.encode(text.slice(at, m.index)), u = m[0].charCodeAt(0);
    parts.push(b, Uint8Array.of(0xe0 | (u >> 12), 0x80 | ((u >> 6) & 0x3f), 0x80 | (u & 0x3f)));
    len += b.length + 3; at = m.index + 1;
  }
  const tail = enc.encode(text.slice(at));
  parts.push(tail); len += tail.length;
  const out = new Uint8Array(len); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
// (ignoreBOM: a U+FEFF the text has is the text's, at its start or after a
// lone surrogate -- a decoder otherwise drops one leading each decode)
const utf8 = () => new TextDecoder('utf-8', { ignoreBOM: true });
function unwtf8(bytes) {
  const dec = utf8();
  let s = '', at = 0;
  for (let i = 0; i + 2 < bytes.length; i++) {
    if (bytes[i] !== 0xed || bytes[i + 1] < 0xa0 || bytes[i + 1] > 0xbf || (bytes[i + 2] & 0xc0) !== 0x80) continue; // (a lone surrogate's three bytes; any other ED is the decoder's -- a damaged one read as 3 bytes made 1 char of what the inflate counted as 2)
    s += dec.decode(bytes.subarray(at, i)) + String.fromCharCode(((bytes[i] & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f));
    at = i + 3; i += 2;
  }
  return s + dec.decode(bytes.subarray(at));
}

// A link's text carries its CRC-32 (4 bytes before the data, markers x X w
// W): one character changed in a link opened as other valid JSON -- an
// invoice 1042 as 1043, "valid" -- 635 of 8,820 such changes. Links made
// before (z Z r R) open as they did.
// (cut short or a character changed: the two look alike to the check)
const DAMAGED = 'the link is damaged: cut short or changed — copy the whole link again';
let CRC = null;
function crc32(b) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const withCrc = (crc, data) => { const o = new Uint8Array(data.length + 4); o[0] = crc >>> 24; o[1] = (crc >>> 16) & 0xff; o[2] = (crc >>> 8) & 0xff; o[3] = crc & 0xff; o.set(data, 4); return o; };
// (maxLen: the link's limit, its payload's chars; past it, refused -- found
// as the text deflates)
export async function encodeShare(text, maxLen = Infinity) {
  const lone = HAS_LONE.test(text);
  const bytes = lone ? wtf8(text) : new TextEncoder().encode(text);
  const maxBytes = Math.floor((maxLen - 1) * 3 / 4) - 4; // (base64: 4 chars per 3 bytes, after the marker; the CRC's 4)
  const crc = crc32(bytes);
  if (typeof CompressionStream === 'function') {
    let z;
    try { z = await pipe(bytes, 'deflate-raw', maxBytes); } catch { z = undefined; /* fall through to raw */ }
    // (z null: deflated, it is past the limit -- the raw bytes may still fit)
    if (z && z.length < bytes.length) return (lone ? 'X' : 'x') + bytesToB64url(withCrc(crc, z));
  }
  if (bytes.length > maxBytes) throw new Error(TOO_LARGE);
  return (lone ? 'W' : 'w') + bytesToB64url(withCrc(crc, bytes));
}
export const TOO_LARGE = 'too large to share as a link — download the file and share that instead';

// (maxLen: the text's limit, in chars -- a link inflating to a text surely
// longer is refused as it inflates, so past maxLen chars, not 3 bytes a char;
// the rest once decoded)
// (info: given, its badBytes set to a link's bytes that were no UTF-8 -- each shown as U+FFFD, said as a file's are)
export async function decodeShare(payload, maxLen = Infinity, info = null) {
  const maxBytes = 3 * maxLen;
  // (white space -- a chat app wrapping the link, a space pasted in, %20 as
  // location.hash keeps it -- dropped, before the marker too)
  payload = String(payload || '').replace(/%(?:20|0[9AaDd])|\s+/g, '');
  // (a letter, digit, - or _ percent-encoded -- %77 for w, as some apps write a
  // link -- is the same link: read as the character, not "damaged")
  payload = payload.replace(/%([0-9A-Fa-f]{2})/g, (m, h) => { const c = String.fromCharCode(parseInt(h, 16)); return /[A-Za-z0-9\-_]/.test(c) ? c : m; });
  if (!payload) throw new Error('empty share payload');
  const marker = payload[0];
  // (white space -- a chat app wrapping the link -- dropped; any other
  // character no link has is a damaged link, refused: "&utm_source=chat"
  // after it read as data, the text decoded wrong)
  // (%20 too: location.hash is not decoded -- a space pasted in reads as it)
  const body = payload.slice(1).replace(/%(?:20|0[9AaDd])|\s+/g, '');
  if (/[^A-Za-z0-9\-_]/.test(body)) throw new Error('the link is damaged: it has characters a share link does not (something was added to it?)');
  // (a length no link has: cut short -- a chat app's limit -- said as such,
  // not as "added to")
  if (body.length % 4 === 1) throw new Error('the link is damaged: it was cut short (copy the whole link)');
  let bytes = b64urlToBytes(body);
  let out, crc = null;
  if ('xXwW'.includes(marker)) {
    if (bytes.length < 4) throw new Error('the link is damaged: it was cut short (copy the whole link)');
    crc = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0; bytes = bytes.subarray(4);
  }
  if (marker === 'x' || marker === 'X') {
    if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot decompress the share link');
    try { out = await unpipe(bytes, 'deflate-raw', maxBytes, maxLen); } catch (err) { if (/too large/.test(err.message)) throw err; throw new Error(DAMAGED); }
  } else if (marker === 'w' || marker === 'W') {
    out = bytes;
  } else if ('zZrR'.includes(marker)) {
    // (an older link, no check of its own: one whose marker alone was changed
    // -- x read as r -- carries a check that fits the rest: damaged, said so;
    // it opened as the check's 4 bytes and the deflated text, "2 problems")
    if (bytes.length >= 4) {
      const c = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0, rest = bytes.subarray(4);
      // (refused even when the rest is good UTF-8: a w link's check bytes are
      // UTF-8 one time in twelve, and opened so as an older link, its 4 bytes
      // in front -- a genuine old link whose first 4 bytes are the check of
      // the rest is one in 2^32, or made so on purpose)
      if (crc32(rest) === c) throw new Error(DAMAGED);
      if (typeof DecompressionStream === 'function') { let inf = null; try { inf = await unpipe(rest, 'deflate-raw', maxBytes, maxLen); } catch {} if (inf && crc32(inf) === c) throw new Error(DAMAGED); }
    }
    if (marker === 'z' || marker === 'Z') {
      if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot decompress the share link');
      // (said as a damaged link, as x's: the browser's "invalid distance too far back" was shown)
      try { out = await unpipe(bytes, 'deflate-raw', maxBytes, maxLen); } catch (err) { if (/too large/.test(err.message)) throw err; throw new Error(DAMAGED); }
    } else out = bytes;
    if (info) info.unchecked = true;
  } else {
    // (a mark this version does not know: a newer version's, or a damaged link's first letter -- "QUJD"x400000 was said newer only)
    throw new Error('this link is not one this version reads — it is damaged, or from a newer version: reload the page online, or ask for the link again');
  }
  if (crc !== null && crc32(out) !== crc) throw new Error(DAMAGED);
  let text;
  if (marker === 'Z' || marker === 'R' || marker === 'X' || marker === 'W') text = unwtf8(out);
  else {
    try { text = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(out); } catch {
      text = utf8().decode(out);
      // (each replacement the decoder made: its U+FFFDs less those the bytes spelled)
      let made = 0, spelt = 0; for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 0xfffd) made++;
      for (let i = 0; i + 2 < out.length; i++) if (out[i] === 0xef && out[i + 1] === 0xbf && out[i + 2] === 0xbd) spelt++;
      if (info) info.badBytes = Math.max(1, made - spelt);
    }
  }
  if (text.length > maxLen) throw new Error('the shared document is too large');
  return text;
}

// The fragment a link carries, and the soft cap past which sharing apps may
// truncate it (the page warns and offers a file instead).
export const SHARE_SOFT_CAP = 32 * 1024;

// a YAML document's link is #yaml= (it opens as YAML); JSON's #data=
export function shareUrl(base, payload, kind = 'json') {
  const u = new URL(base);
  // (the document travels in the fragment; the page's query -- a ?src=
  // address, a token in it -- is not the recipient's, nor the server's)
  // (the node to show goes in the fragment too: as ?path= its keys -- a
  // document's own words, "customers["alice@corp"].ssn" -- went to the
  // server with every open of the link)
  const path = u.searchParams.get('path');
  u.search = ''; u.hash = '';
  // (written on, not set as u.hash: Firefox takes no address past 1,048,576 characters, and setting one did nothing,
  // unsaid -- "link copied (23 characters)", the start page's address with no document in it)
  return u.toString() + '#' + (path ? 'path=' + encodeURIComponent(path) + '&' : '') + (kind === 'yaml' ? 'yaml=' : 'data=') + payload;
}

// -> { payload, kind } or null
// (and path: the fragment's path=, before the data -- or null)
export function readShareFragment(hash) {
  // (or after it, as a hand-made link puts it: "#data=…&path=a" was a damaged link)
  // (its = and & coded on the way -- "#data%3D…", "&amp;data=" -- by a mail program or a redirect: the same link, tried as
  // written first; it was the start page, unsaid)
  const read = (s) => /^#?(?:path=([^&]*)&(?:amp;)?)?(data|yaml)=(.*?)(?:&(?:amp;)?path=([^&]*))?$/i.exec(s), h = hash || '';
  let m = read(h);
  // (only its = coded, or only its &: those put back alone, the path's own code kept -- all of it decoded, a key "x&data=y"
  // cut the link in two, "damaged"; and "a&b" was the start page. A payload with one still in it: coded whole, below)
  if (!m) { m = read(h.replace(/%26(?=(?:path|data|yaml)=)|&amp;(?=(?:path|data|yaml)%3D)/gi, '&').replace(/(^#?|&)(path|data|yaml)%3D/gi, '$1$2=')); if (m && /%(?:25)?(?:26|3D)/i.test(m[3])) m = null; }
  if (!m && /^#?(?:path|data|yaml)(?:=|%(?:25)?3D)/i.test(h)) { m = read(h.replace(/&amp;/g, '&')); for (let s = h, n = 0; !m && n < 2; n++) { try { s = decodeURIComponent(s); } catch { break; } m = read(s); } } // (#DATA= too: typed or changed in case, an empty page, unsaid) // ("#data=" too: a link cut short, said -- an empty page, unsaid)
  if (!m) return null;
  let path = null;
  const p = m[1] != null ? m[1] : m[4];
  if (p != null) { try { path = decodeURIComponent(p); } catch { path = p; } }
  return { payload: m[3], kind: m[2].toLowerCase() === 'yaml' ? 'yaml' : 'json', path };
}
// What a shared text seems to hold that is a secret -- for a word in the
// share panel, never a refusal. By shapes a secret has: a JWT, an AWS key
// id, a PEM private key, a password in a URL; or a key named so (accessToken,
// db_password, x-api-key) whose value is token-like -- 16+ characters, no
// space, letters and digits. Key names alone said "cookie" for a
// package.json dependency and "password" for an OpenAPI property or a
// form's label. Every pattern bounded: one line of 40,000 "-" took 2 s.
// A key that names a secret: a strong word (password, secret, an API, access or private key,
// a credential) always; "token" or "auth" only where they are not a page token, a tokenizer, a
// count or a flag -- prevPageToken, tokenizer_config, max_tokens, isAuth were named
const STRONG_KEY = /pass(?:word|wd|phrase)|secret|api[-_]?key|access[-_]?key|private[-_]?key|credential/i;
const TOKEN_KEY = /token|authorization|(?:^|[_.-])auth(?:[_.-]?(?:token|key))?(?:$|[_.-])|auth(?:Token|Key)\b|^o?auth$/i;
const AUTH_CAMEL = /[a-z0-9]Auth(?:$|[A-Z_.-])|^auth(?:Header|Secret)$/; // (basicAuth, proxyAuth, bearerAuth; not authDomain)
const NOT_SECRET_KEY = /tokeni[sz]|tokens?[_-]?(?:count|type|limit|usage|ids?)|max[_-]?(?:new[_-]?)?tokens|^(?:is|has|needs?|requires?|use|skip|no|with|enable|disable)[_-]?auth/i;
// (a page's token in any case -- nextpagetoken, NextPageToken -- not homepage_token's; and the cursors named for paging)
const PAGE_TOKEN = /(?:^|[_.-]|next|prev(?:ious)?|last|first|cur(?:rent)?)page[_-]?token|^(?:next|prev(?:ious)?|continuation|pagination|cursor)[_-]?token$/i; // (a page's token, not homepage_token's)
// (a key that names a secret, not one that holds it: secretName, credentialId, secret_version, passwordPolicy -- a
// Kubernetes secretName was warned of)
// (as a word of the key's own: after a _ . -, or a capital after a small letter -- ANDROID was read as ending in "id";
// and a key for one kept elsewhere, existingSecret -- not existingPassword -- or for its scheme, password_hasher; ID, URL
// in capitals too, accessKeyID, and the compounds written small, secretname)
const NAME_WORDS = 'name|ref|id|version|url|uri|policy|path|file|arn|type|label|length|ttl|hint|field|prompt|algorithm|hasher|regex|pattern|format|host|domain';
const NAMES_SECRET = new RegExp(`(?:(?:^|[_.-])(?:${NAME_WORDS})|(?:^|[_.-]|(?<=[a-z0-9]))(?:${NAME_WORDS.toUpperCase()})|(?<=[a-z0-9])(?:${NAME_WORDS.split('|').map((w) => w[0].toUpperCase() + w.slice(1)).join('|')})|(?:secret|password|passwd|credentials?|key)(?:name|file|path|id|url|uri|ref|arn))s?$|^existing[\\w.-]*[sS]ecret`);
// (a placeholder, whole or in parts -- ${DB_PASSWORD}, {{ .pw }}, <password>, %(pw)s, $DB_PASS_2 -- is no secret; a default
// written in it is one: ${DB_PASSWORD:-Xk29dk3kd93k} is read as its default; nor is the bare word, a fixture's "password123")
// (each character read one way only: a "_" the name's or the separator's hung on "$A_$A_…!")
// (a host's last part, its others whatever a cloud made them: dev-8x2k3j4a5.us.auth0.com)
const HOST_END = /\.(?:com|net|org|io|dev|app|cloud|co|ai|eu|uk|de|local|localhost|internal|svc|lan|test|example)(?::\d+)?$/;
const PLACEHOLDER = /^(?:(?:\$\{[^{}]*\}|\$?\{\{[^{}]*\}\}|<[^<>]*>|%\([^()]*\)s|\$\([A-Za-z0-9_.-]+\))[-_.:\/@]*|\$[A-Z_][A-Z0-9_]*[-.:\/@]*)+$/;
const WITH_DEFAULT = /^\$\{(?:\w+:-|[A-Z_][A-Z0-9_]*(?:-|:(?![?+=-])))(.*)\}$/;
// (${NAME:?a message} too, its value here cut at the message's first space)
const REQUIRED = /^\$\{[A-Za-z_]\w*:?\?/;
// (a name, a route or a reference with the word in it -- form.password.label2, ERR_PASSWORD_001, /v1/reset-password,
// npm:password-hash@1.2.2, vault:secret/data/app1#password, $db_password1: words and short numbers with separators
// between, each word in one case or camel. Not "Summer-Password-2024", nor one with a longer run of digits. And written as
// one is: with a / or a . between its words ("root/password1" is a login), in capitals with _, $name_name, or ending in @1.2.3 or .v1 ("company-password-v1" is one) -- "company-password-123" and
// "my_secret_password_12" are passwords)
const PART = /^(?:(?:[a-z]{1,24}(?:[A-Z][a-z]{1,24}){0,6}|[A-Z]{1,24})\d{0,2}|[vV]?\d{1,3}|\d{12})$/;
const isName = (v) => { if (v.length > 256 || !/password|passwd|secret/i.test(v)) return false; const p = v.split(/[._/:#@$-]+/); return (/^(?:arn|npm):|^[A-Z]+(?:_[A-Z0-9]+)+$|^\$[A-Za-z]+_|^aws[-:]secretsmanager\b|@\d+\.\d+\.\d+$|\.v\d+(?:\.\d+)*$/.test(v) || (p.length > 2 && /[^/]\/[^/]/.test(v)) || (/\w\.\w/.test(v) && /[A-Za-z]\d{0,2}$/.test(v))) && p.every((w) => !w || PART.test(w)); };
const DATE_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:[.,]\d{1,9})?)?(?:Z|[+-]\d\d:?\d\d)?$/i; // (when, not what: AWS's "PasswordLastUsed": "2024-05-01T10:00:00Z", tokenExpiresAt)
const BARE_WORD = /^(?:my|your|the)?[_-]?(?:password|passwd|secret)[_-]?\d{0,4}$/i;
const secretKey = (k) => !NAMES_SECRET.test(k.replace(/[_.-]+$/, '')) && (STRONG_KEY.test(k) || ((TOKEN_KEY.test(k) || AUTH_CAMEL.test(k)) && !NOT_SECRET_KEY.test(k) && !PAGE_TOKEN.test(k)));
// (a JWT: found at ".eyJ", where its payload starts, then checked out from there -- "\beyJ" left
// "xeyJ…", "%3DeyJ…", a "\neyJ…" in a JSON string unsaid; a pattern from every "eyJ" took 10 s on
// 10 MB of them. Header and payload each read as the start of a JSON object -- {"key": --
// "hockeyJersey12345.eyJunkFood12345.v2" was one; a short or unsigned one is one too)
const W = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45;
// (its first key read whole, up to 180 characters: ASP.NET's "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name" is 60 --
// a 40-character cut missed the token; no control byte in it -- "név" is UTF-8's bytes -- as a decoded word's seldom has none)
const jsonStart = (seg) => { try { const s = seg.slice(0, 256).replace(/-/g, '+').replace(/_/g, '/'); const d = atob(s.slice(0, s.length - (s.length % 4))); return /^\{\s*"[\x20\x21\x23-\x7e\x80-\xff]{1,180}"\s*:/.test(d); } catch { return false; } };
function hasJwt(t) {
  for (let i = t.indexOf('.eyJ'); i >= 0; i = t.indexOf('.eyJ', i + 1)) {
    let s = i; while (s > 0 && i - s < 1024 && W(t.charCodeAt(s - 1))) s--;
    let e = i + 1; while (e < t.length && e - i < 8192 && W(t.charCodeAt(e))) e++;
    const pay = t.slice(i + 1, e); if (pay.length < 8 || !jsonStart(pay)) continue;
    if (e < t.length && t[e] !== '.' ) continue; // (header.payload. -- its signature may be empty)
    const run = t.slice(s, i);
    // (glued to anything -- jwt_eyJ… -- its decoding the test; the first 4 "eyJ" of the run tried, a run of them bounded)
    for (let h = run.indexOf('eyJ'), n = 0; h >= 0 && n < 4; h = run.indexOf('eyJ', h + 1), n++) if (run.length - h >= 8 && jsonStart(run.slice(h))) return true;
  }
  return false;
}
export function secretHints(t, max = 4) {
  const found = [];
  const add = (s) => { if (found.length < max && !found.includes(s)) found.push(s); };
  if (hasJwt(t)) add('a JWT');
  if (/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/.test(t)) add('an AWS access key');
  if (/-----BEGIN [A-Z ]{0,40}PRIVATE KEY(?: BLOCK)?-----/.test(t)) add('a private key');
  // (tokens told by how they begin, whatever their key is called, in a text or an address too)
  // (not a README's stand-in, one letter 8 times over within its first 40: "…_xxxxxxxx…"; the digits bounded: 8,000,000 of
  // them ended Share in "Maximum call stack size exceeded", unsaid)
  if (/\b(?:gh[oprsu]_(?=[A-Za-z0-9]{36})|github_pat_(?=[A-Za-z0-9_]{60}))(?![\w-]{0,31}([A-Za-z])\1{7})/.test(t)) add('a GitHub token');
  if (/\bglpat-(?=[A-Za-z0-9_-]{20})(?![\w-]{0,31}([A-Za-z])\1{7})/.test(t)) add('a GitLab token');
  if (/\bxox[abeoprs]-(?=\d{8,20}-[A-Za-z0-9-]{10})(?![\w-]{0,31}([A-Za-z])\1{7})/.test(t)) add('a Slack token');
  if (/\b[rs]k_live_(?=[A-Za-z0-9]{16})(?![\w-]{0,31}([A-Za-z])\1{7})/.test(t)) add('a Stripe key');
  if (/\bAIza(?=[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-]))(?![\w-]{0,31}([A-Za-z])\1{7})/.test(t)) add('a Google API key');
  // (\/ too: PHP's json_encode writes a URL's slashes so)
  if (/:\\?\/\\?\/[^/\s:@"'\\]{1,256}:[^/\s@"'\\]{1,256}@/.test(t)) add('a password in a URL');
  // (a value with its JSON escapes -- "Xk29dk3kd93kd\/k3k" was passed over; 8 characters where the key is a password's or a
  // secret's, as people's passwords are -- "S3cret!pw9" was; 16 where it is a token's or auth's)
  // (and KEY=value, an environment's: compose's "- POSTGRES_PASSWORD=…", docker inspect's "Env")
  // (a header's scheme before it -- "Authorization": "Bearer …" -- taken off: its space ended the value, unsaid)
  const re = /"([A-Za-z0-9_.-]{1,64})"[ \t]*:[ \t]*"((?:(?:Bearer|Basic|Token) )?(?:[^"\\\s]|\\[^\s]){8,512})"|^[ \t]*(?:-[ \t]+)?([A-Za-z0-9_.-]{1,64})[ \t]*:[ \t]+["']?((?:(?:Bearer|Basic|Token) )?[^"'\s]{8,512})|(?:"|^[ \t]*-[ \t]+["']?)([A-Za-z0-9_.-]{1,64})=([^"'\\\s]{8,512})/gm;
  // (named beside its value: a HAR's {"name": "Authorization", "value": "Bearer …"}, a Kubernetes env's "- name: DB_PASSWORD" over "value: …")
  const pair = /"(?:name|key)"[ \t]*:[ \t]*"([A-Za-z0-9_.-]{1,64})"\s{0,200},\s{0,200}"value"[ \t]*:[ \t]*"((?:(?:Bearer|Basic|Token) )?(?:[^"\\\s]|\\[^\s]){8,512})"|\bname:[ \t]+["']?([A-Za-z0-9_.-]{1,64})["']?[ \t]*\r?\n[ \t]*value:[ \t]+["']?((?:(?:Bearer|Basic|Token) )?[^"'\s]{8,512})/gi;
  for (const each of [re, pair]) for (const m of t.matchAll(each)) {
    if (found.length >= max) break;
    const key = m[1] || m[3] || m[5]; let v = (m[2] || m[4] || m[6]).replace(/^(?:Bearer|Basic|Token) /i, '');
    // (decoded: "Contrase\u00f1a" had a letter and digits in its escape)
    if (m[2] && v.includes('\\')) { try { v = JSON.parse('"' + v + '"'); } catch { /* as written */ } }
    for (let d, n = 0; n < 3 && (d = WITH_DEFAULT.exec(v)); n++) v = d[1];
    if (each === pair && !/pass(?:word|wd|phrase)|pwd/i.test(key) && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?$/.test(v) && (HOST_END.test(v) || !v.split('.').some((p) => p.length > 9 && /\d.*[a-z].*\d/.test(p)))) continue; // (a host's name -- not "9f8e7d6c5b4a.3f2e1d"; a dotted key, spring.datasource.password, warned of)
    if (PLACEHOLDER.test(v) || BARE_WORD.test(v) || REQUIRED.test(v) || DATE_TIME.test(v) || isName(v)) continue;
    if (secretKey(key) && v.length >= (STRONG_KEY.test(key) ? 8 : 16) && /[A-Za-z]/.test(v) && /\d/.test(v) && !/:\\?\/\\?\//.test(v)) add(JSON.stringify(key.length > 40 ? key.slice(0, 40) + '…' : key));
  }
  return found;
}
