// json.place smart value previews: detect what a string value represents so
// the viewer can render a swatch, thumbnail, formatted date, link or decoded
// JWT instead of raw text. Pure detection; no network. (JSON Hero's insight.)

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)([?#]|$)/i;
const URL_RE = /^https?:\/\/[^\s]+$/i;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC_RE = /^(rgb|rgba|hsl|hsla)\(\s*[^)]+\)$/i;
const NAMED = new Set(['black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'brown', 'gray', 'grey', 'cyan', 'magenta', 'lime', 'navy', 'teal', 'olive', 'maroon', 'silver', 'gold', 'indigo', 'violet', 'transparent']);
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;
const B64URL = /^[A-Za-z0-9_-]+$/;

export function detectKind(value) {
  if (typeof value !== 'string' || value.length === 0) return { kind: 'none' };
  const v = value.trim(); // (a link, an image, a token: as a browser reads an address -- a block scalar's "https://x\n" is one; a date and a colour as written, below)
  // (a base64 image whose data is not base64: a broken-image icon, the value not shown)
  // (its media type alone says base64: an SVG with a base64 image inside it is not; the padding may be left off,
  // as the browser takes it; spaces the browser drops -- tab, line breaks, space -- and no others)
  if (v.startsWith('data:image/')) {
    const comma = v.indexOf(','), b64 = comma > 0 && /;base64$/i.test(v.slice(0, comma));
    if (!b64 && comma > 0) return { kind: 'image', src: v };
    const b = comma > 0 ? v.slice(comma + 1).replace(/[\t\n\f\r ]+/g, '') : '';
    if (b && /^[A-Za-z0-9+/]*={0,2}$/.test(b) && (b.includes('=') ? b.length % 4 === 0 : b.length % 4 !== 1)) return { kind: 'image', src: v }; // (padded: whole; one = of two dropped is broken)
  }
  if (URL_RE.test(v)) {
    if (IMAGE_EXT.test(v)) return { kind: 'image', src: v };
    return { kind: 'url', href: v };
  }
  // (#123, #1234 -- digits alone: an issue or an item number, not a colour; one digit repeated -- #000, #333, #999 -- a grey)
  // (a colour and a date as written, not trimmed -- " 2024-01-01" showed "2024-01-01 (Monday)", its space gone, unsaid; a name
  // in lower case only -- "Gold", "Olive" a tier or a name, drawn as a swatch)
  if ((HEX_RE.test(value) && !/^#(?!(\d)\1{2,3}$)\d{3,4}$/.test(value)) || FUNC_RE.test(value) || NAMED.has(value)) return { kind: 'color', color: value };
  const date = isoDate(value);
  if (date) return { kind: 'date', iso: value, ...date };
  const jwt = tryJwt(v);
  if (jwt) return { kind: 'jwt', ...jwt };
  return { kind: 'none' };
}

// A date (or date-time) that is a real one: 2024-02-30 is not (Date would
// roll it to March 1), nor 24:00 or minute 60. text: how it reads --
// with a zone, the instant in UTC; without one, it names no instant (Date
// would read it in this browser's zone), so as written.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function isoDate(v) {
  const m = ISO_RE.exec(v);
  if (!m) return null;
  const [y, mo, d, h = 0, mi = 0, s = 0] = m.slice(1, 7).map((x) => (x === undefined ? undefined : Number(x)));
  const day = new Date(0); day.setUTCFullYear(y, mo - 1, d); // (Date.UTC reads years 0-99 as 1900-1999)
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  const weekday = DAYS[day.getUTCDay()];
  if (m[4] === undefined) return { text: `${v} (${weekday})` };
  if (!m[7]) return { text: `${v} (${weekday}; no time zone given)` };
  const at = new Date(v.replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  // (the fraction as written: a Date keeps milliseconds -- 10:00:00.123456Z read 10:00:00.123, .0004Z 10:00:00)
  const frac = /\.(\d*[1-9])/.exec(v);
  return isNaN(at.getTime()) ? null : { text: at.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, '') + (frac ? '.' + frac[1] : '') + ' UTC', date: at };
}

const isObj = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
function tryJwt(v) {
  const parts = v.split('.');
  // (an unsigned token -- alg "none" -- has an empty signature: "h.p.")
  if (parts.length !== 3 || !parts.every((p, i) => (p.length > 0 || i === 2) && (!p || B64URL.test(p)))) return null;
  try {
    const ht = b64urlDecode(parts[0]), pt = b64urlDecode(parts[1]);
    const header = JSON.parse(ht);
    const payload = JSON.parse(pt);
    if (!isObj(header) || !isObj(payload)) return null; // (a JWT's header and claims are objects: "W10" is [])
    if (!Object.hasOwn(header, 'alg')) return null; // (and its header names its algorithm: "e30.e30.x", {} and {}, read as a token)
    // (shown with its numbers as written, where the engine can: 9007199254740993 read 9007199254740992)
    let json = null;
    if (typeof JSON.rawJSON === 'function') { try { const keep = (k, v, c) => (typeof v === 'number' && c && typeof c.source === 'string' ? JSON.rawJSON(c.source) : v); json = JSON.stringify({ header: JSON.parse(ht, keep), payload: JSON.parse(pt, keep) }, null, 2); } catch { json = null; } }
    return { header, payload, json };
  } catch { return null; }
}

function b64urlDecode(s) {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + pad;
  if (typeof atob === 'function') return decodeURIComponent(escape(atob(b64)));
  return Buffer.from(b64, 'base64').toString('utf8');
}

// A short human label for a detected kind, for the tree/insight UI.
export function previewLabel(p) {
  switch (p.kind) {
    case 'image': return 'image';
    case 'color': return p.color;
    case 'date': return p.text;
    case 'url': return p.href;
    case 'jwt': return 'JWT' + (typeof p.header.alg === 'string' && p.header.alg ? ' · ' + p.header.alg : '');
    default: return '';
  }
}