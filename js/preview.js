// json.place smart value previews: detect what a string value represents so
// the viewer can render a swatch, thumbnail, formatted date, link or decoded
// JWT instead of raw text. Pure detection; no network. (JSON Hero's insight.)

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)([?#]|$)/i;
const URL_RE = /^https?:\/\/[^\s]+$/i;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC_RE = /^(rgb|rgba|hsl|hsla)\(\s*[^)]+\)$/i;
const NAMED = new Set(['black', 'white', 'red', 'green', 'blue', 'yellow', 'orange', 'purple', 'pink', 'brown', 'gray', 'grey', 'cyan', 'magenta', 'lime', 'navy', 'teal', 'olive', 'maroon', 'silver', 'gold', 'indigo', 'violet', 'transparent']);
const ISO_RE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const B64URL = /^[A-Za-z0-9_-]+$/;

export function detectKind(value) {
  if (typeof value !== 'string' || value.length === 0) return { kind: 'none' };
  const v = value.trim();
  if (v.startsWith('data:image/')) return { kind: 'image', src: v };
  if (URL_RE.test(v)) {
    if (IMAGE_EXT.test(v)) return { kind: 'image', src: v };
    return { kind: 'url', href: v };
  }
  if (HEX_RE.test(v) || FUNC_RE.test(v) || NAMED.has(v.toLowerCase())) return { kind: 'color', color: v };
  if (ISO_RE.test(v)) {
    const d = new Date(v.length === 10 ? v + 'T00:00:00Z' : v);
    if (!isNaN(d.getTime())) return { kind: 'date', iso: v, date: d };
  }
  const jwt = tryJwt(v);
  if (jwt) return { kind: 'jwt', ...jwt };
  return { kind: 'none' };
}

function tryJwt(v) {
  const parts = v.split('.');
  if (parts.length !== 3 || !parts.every((p) => p.length > 0 && B64URL.test(p))) return null;
  try {
    const header = JSON.parse(b64urlDecode(parts[0]));
    const payload = JSON.parse(b64urlDecode(parts[1]));
    if (typeof header !== 'object' || header === null) return null;
    return { header, payload };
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
    case 'date': return p.date.toISOString();
    case 'url': return p.href;
    case 'jwt': return 'JWT' + (p.header.alg ? ' · ' + p.header.alg : '');
    default: return '';
  }
}