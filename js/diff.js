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
  const t = String(v), m = /^(-?\d*?)(0{6,})$/.exec(t);
  return t.length > 21 && m && m[1] && m[1] !== '-' ? `${m[1].length > 2 ? m[1][0] + (m[1][0] === '-' ? m[1][1] + '.' + m[1].slice(2) : '.' + m[1].slice(1)) : m[1]}e${m[2].length + Math.max(0, m[1].replace('-', '').length - 1)}`.replace(/\.e/, 'e') : t;
}
// a value as one short line: a container by its size, a scalar as JSON (capped)
export function diffPreview(v) {
  const k = kind(v);
  if (k === 'array') return `[${v.length}]`;
  if (k === 'object') return `{${Object.keys(v).length}}`;
  // (an integer of many trailing zeros -- 1e400 read exactly -- in its short
  // form, the same value: 401 digits filled the line)
  const s = k === 'bigint' ? shortInt(v) : k === 'decimal' ? String(v) : JSON.stringify(v);
  return s.length > PREVIEW ? cutText(s, PREVIEW - 1) + '…' : s;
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