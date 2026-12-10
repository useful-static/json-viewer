// json.place structural diff: compare two plain JS values and list the changes
// (added / removed / changed) with their paths. Objects diff by key, arrays by
// index. Bounded by a change cap so a large diff stays responsive. Pure.

const CAP = 5000;

export function diff(a, b, cap = CAP) {
  const out = [];
  walk(a, b, '$', out, cap);
  return out;
}

function walk(a, b, path, out, cap) {
  if (out.length >= cap) return;
  if (deepEqual(a, b)) return;
  const ta = kind(a), tb = kind(b);
  if (ta === 'object' && tb === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const p = path + '.' + k;
      if (!(k in a)) push(out, { path: p, kind: 'added', new: b[k] }, cap);
      else if (!(k in b)) push(out, { path: p, kind: 'removed', old: a[k] }, cap);
      else walk(a[k], b[k], p, out, cap);
    }
  } else if (ta === 'array' && tb === 'array') {
    const n = Math.max(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const p = path + '[' + i + ']';
      if (i >= a.length) push(out, { path: p, kind: 'added', new: b[i] }, cap);
      else if (i >= b.length) push(out, { path: p, kind: 'removed', old: a[i] }, cap);
      else walk(a[i], b[i], p, out, cap);
    }
  } else {
    push(out, { path, kind: 'changed', old: a, new: b }, cap);
  }
}

function push(out, change, cap) { if (out.length < cap) out.push(change); }

function kind(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

function deepEqual(a, b) {
  if (a === b) return true;
  const ta = kind(a), tb = kind(b);
  if (ta !== tb) return false;
  if (ta === 'array') {
    if (a.length !== b.length) return false;
    return a.every((x, i) => deepEqual(x, b[i]));
  }
  if (ta === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => k in b && deepEqual(a[k], b[k]));
  }
  return false;
}