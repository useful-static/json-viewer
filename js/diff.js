// json.place structural diff: compare two plain JS values and list the changes
// (added / removed / changed) with their paths. Objects diff by key, arrays by
// index. Bounded by a change cap so a large diff stays responsive. Pure.
// A change: { kind, path (path.js jsonPath), parts, old?, new? }.
import { jsonPath } from './path.js';
import { cutText } from './limits.js';
import { Decimal, numCompare } from './tree-query.js';

const CAP = 5000;
const PREVIEW = 60;

// (past cap: the first cap, and out.truncated -- there are more)
export function diff(a, b, cap = CAP) {
  const out = [];
  walk(a, b, [], out, cap + 1);
  if (out.length > cap) { out.length = cap; out.truncated = true; }
  return out;
}

function shortInt(v) {
  const t = String(v), neg = t[0] === '-', d = neg ? t.slice(1) : t, m = /^(\d*?[1-9])(0{6,})$/.exec(d);
  if (t.length <= 21 || !m) return t;
  return (neg ? '-' : '') + d[0] + (m[1].length > 1 ? '.' + m[1].slice(1) : '') + 'e' + (d.length - 1);
}
// (a decimal in plain form while its exponent is small: 0.10000000000000001,
// not 1.0000000000000001e-1 -- the other side read 0.1)
function plainDecimal(v) {
  const { digits: d, e } = v;
  if (typeof e !== 'number' || e > 0 || e < -(d.length + 6)) return String(v);
  const n = d.length + e; // digits before the point
  const body = e === 0 ? d : n > 0 ? d.slice(0, n) + '.' + d.slice(n) : '0.' + '0'.repeat(-n) + d;
  return (v.neg ? '-' : '') + body;
}
// a value as one short line: a container by its size, a scalar as JSON (capped)
export function diffPreview(v) {
  const k = kind(v);
  if (k === 'array') return `[${v.length}]`;
  if (k === 'object') return `{${Object.keys(v).length}}`;
  // (an integer of many trailing zeros -- 1e400 read exactly -- in its short
  // form, the same value: 401 digits filled the line)
  const s = k === 'bigint' ? shortInt(v) : k === 'decimal' ? plainDecimal(v) : Object.is(v, -0) ? '-0' : JSON.stringify(v); // (-0 as written: "0 → 1")
  return s.length > PREVIEW ? cutText(s, PREVIEW - 1) + '…' : s;
}

// a changed value's two previews: when cut alike -- a 100-digit number, a long
// string, changed past the cut -- each shown around its first difference
// (both sides read the same, the change not seen)
export function diffPreviewPair(a, b) {
  const pa = diffPreview(a), pb = diffPreview(b);
  if (pa !== pb) return [pa, pb];
  const full = (v) => { const k = kind(v); return k === 'bigint' || k === 'decimal' ? String(v) : JSON.stringify(v); };
  // (two strings: compared as written, not as their JSON -- a window opened
  // inside an escape, "00" shown that is not in the string)
  if (typeof a === 'string' && typeof b === 'string') {
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let from = Math.max(0, i - 20);
    while (from > 0 && i - from < 32 && (/\p{M}/u.test(a[from]) || (a.charCodeAt(from) >= 0xdc00 && a.charCodeAt(from) < 0xe000) || a.charCodeAt(from) === 0x200d || a.charCodeAt(from - 1) === 0x200d)) from--; // (not inside a character)
    const win = (s) => { const t = JSON.stringify(s.slice(from)).slice(1); return (from ? '…' : '"') + (t.length > PREVIEW - 2 ? cutText(t, PREVIEW - 2) + '…' : t); };
    return [win(a), win(b)];
  }
  const fa = full(a), fb = full(b);
  if (typeof fa !== 'string' || typeof fb !== 'string' || fa === fb) return [pa, pb];
  let i = 0; while (i < fa.length && i < fb.length && fa[i] === fb[i]) i++;
  let from = Math.max(0, i - 20);
  if (from && fa.charCodeAt(from) >= 0xdc00 && fa.charCodeAt(from) < 0xe000) from--; // (not inside a surrogate pair)
  const win = (s) => { let t = s.slice(from); t = t.length > PREVIEW - 2 ? cutText(t, PREVIEW - 2) + '…' : t; return (from ? '…' : '') + t; };
  return [win(fa), win(fb)];
}

// (one pass: a container is walked, not first compared whole -- that was
// once per level, depth x size; the path is one stack, copied into a change)
function walk(a, b, parts, out, cap) {
  if (out.length >= cap) return;
  const ta = kind(a), tb = kind(b);
  if (ta === 'object' && tb === 'object') {
    for (const k of Object.keys(a)) {
      parts.push({ key: k });
      if (!Object.hasOwn(b, k)) push(out, { parts: parts.slice(), kind: 'removed', old: a[k] }, cap);
      else walk(a[k], b[k], parts, out, cap);
      parts.pop();
      if (out.length >= cap) return;
    }
    for (const k of Object.keys(b)) {
      if (Object.hasOwn(a, k)) continue;
      parts.push({ key: k });
      push(out, { parts: parts.slice(), kind: 'added', new: b[k] }, cap);
      parts.pop();
      if (out.length >= cap) return;
    }
  } else if (ta === 'array' && tb === 'array') {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      parts.push({ index: i });
      if (i >= a.length) push(out, { parts: parts.slice(), kind: 'added', new: b[i] }, cap);
      else if (i >= b.length) push(out, { parts: parts.slice(), kind: 'removed', old: a[i] }, cap);
      else walk(a[i], b[i], parts, out, cap);
      parts.pop();
      if (out.length >= cap) return;
    }
  } else if (!deepEqual(a, b)) {
    push(out, { parts: parts.slice(), kind: 'changed', old: a, new: b }, cap);
  }
}

function push(out, change, cap) { if (out.length < cap) { change.path = jsonPath(change.parts); out.push(change); } }

function kind(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (v instanceof Decimal) return 'decimal'; // (tree-query numberOf: past what a Number or BigInt holds)
  return typeof v;
}

function deepEqual(a, b) {
  if (a === b) return true;
  const ta = kind(a), tb = kind(b);
  if (ta === 'decimal' && tb === 'decimal') return numCompare(a, b) === 0;
  if (ta !== tb) return false;
  if (ta === 'array') {
    if (a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (ta === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k])); // (own: "toString" in any object)
  }
  return false;
}