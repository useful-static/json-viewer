// json.place queries over the compact tree (json-compact.js): the hot ones --
// a window of children, a path's location, the node at an offset, a table
// window -- read the typed arrays directly; view() presents any node in the
// object shape parse() returns, built lazily, for the user-triggered whole-tree
// features (search, schema, CSV, diff...). A view lives for one request: the
// worker makes a fresh one each time, so browsing never rebuilds the object
// tree the compact form replaced.
import { OBJ, ARR, STR, NUM, TRUE, FALSE, lineCol } from './json-compact.js';
import { formatPath } from './path.js';

const NAMES = [null, 'object', 'array', 'string', 'number', 'boolean', 'boolean', 'null'];
const PREVIEW = 200;

// offset just past the string that starts (with its '"') at s
export function strEnd(text, s) {
  let i = s + 1;
  for (;;) {
    const c = text.charCodeAt(i++);
    if (c === 34) return i;
    if (c === 92) i++;
  }
}
export function strValue(text, s, e) {
  const body = text.slice(s + 1, e - 1);
  return body.indexOf('\\') < 0 ? body : JSON.parse(text.slice(s, e));
}
const keyOf = (c, id) => { const ks = c.keyStart[id]; return strValue(c.text, ks, strEnd(c.text, ks)); };
const valueOf = (c, id) => strValue(c.text, c.start[id], c.end[id]);
const rawOf = (c, id) => c.text.slice(c.start[id], c.end[id]);

// child ids of a container as an array, for random access; the last few are
// cached, so scrolling one big array does not re-walk its sibling list
const cache = new Map();
export function childIds(c, id) {
  const hit = cache.get(id);
  if (hit && hit.c === c) return hit.ids;
  const ids = new Int32Array(c.count[id]);
  for (let k = c.first[id], i = 0; k >= 0; k = c.next[k]) ids[i++] = k;
  cache.set(id, { c, ids });
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  return ids;
}

// The node in parse()'s shape (type, start, end, line, col; size + children
// for containers; value, and raw for numbers), every field computed when read:
// a view costs two slots until used, so a feature that stops early (search's
// result cap, schema's sampling) pays only for the nodes it touches. A node's
// children array is built once per view and holds the same objects after.
class VNode {
  constructor(c, id) { this.c = c; this.id = id; }
  get type() { return NAMES[this.c.type[this.id]]; }
  get start() { return this.c.start[this.id]; }
  get end() { return this.c.end[this.id]; }
  get line() { return lineCol(this.c, this.c.start[this.id]).line; }
  get col() { return lineCol(this.c, this.c.start[this.id]).col; }
  get size() { const t = this.c.type[this.id]; return t === OBJ || t === ARR ? this.c.count[this.id] : undefined; }
  get children() {
    const { c, id } = this;
    const t = c.type[id];
    if (t !== OBJ && t !== ARR) return undefined;
    const ch = [];
    for (let k = c.first[id]; k >= 0; k = c.next[k]) ch.push(t === OBJ ? new Member(c, k) : new VNode(c, k));
    Object.defineProperty(this, 'children', { value: ch });
    return ch;
  }
  get value() {
    const { c, id } = this;
    const t = c.type[id];
    if (t === STR) return valueOf(c, id);
    if (t === NUM) return Number(rawOf(c, id));
    if (t === TRUE) return true;
    if (t === FALSE) return false;
    return t === OBJ || t === ARR ? undefined : null;
  }
  get raw() { return this.c.type[this.id] === NUM ? rawOf(this.c, this.id) : undefined; }
}
class Member {
  constructor(c, id) { this.c = c; this.id = id; }
  get key() { return keyOf(this.c, this.id); }
  get keyStart() { return this.c.keyStart[this.id]; }
  get keyEnd() { return this.c.end[this.id]; }
  get node() { const n = new VNode(this.c, this.id); Object.defineProperty(this, 'node', { value: n }); return n; }
}
export const view = (c, id) => new VNode(c, id);

// a view copied out into plain objects, field for field as parse() builds
// them (the tests compare this with parse()'s tree)
export function plainOf(v) {
  const o = { type: v.type, start: v.start, end: v.end, line: v.line, col: v.col };
  if (v.type === 'object') { o.children = v.children.map((m) => ({ key: m.key, keyStart: m.keyStart, keyEnd: m.keyEnd, node: plainOf(m.node) })); o.size = v.size; }
  else if (v.type === 'array') { o.children = v.children.map(plainOf); o.size = v.size; }
  else if (v.type === 'number') { o.raw = v.raw; o.value = v.value; }
  else o.value = v.value;
  return o;
}

export function descC(c, id) {
  if (id < 0) return null;
  const t = c.type[id];
  const d = { type: NAMES[t], start: c.start[id], end: c.end[id] };
  if (t === OBJ || t === ARR) d.size = c.count[id];
  else if (t === STR) { const v = valueOf(c, id); d.preview = v.length > PREVIEW ? v.slice(0, PREVIEW) + '…' : v; d.len = v.length; }
  else if (t === NUM) d.preview = rawOf(c, id);
  else d.preview = t === TRUE ? 'true' : t === FALSE ? 'false' : 'null';
  return d;
}

// the child of an object named key (the FIRST, as resolvePath finds), or -1
function memberIndex(c, id, key) {
  const ids = childIds(c, id);
  for (let i = 0; i < ids.length; i++) if (keyOf(c, ids[i]) === key) return i;
  return -1;
}

export function resolveC(c, parts) {
  let id = 0;
  for (const p of parts) {
    const t = c.type[id];
    if (p.index !== undefined) {
      if (t !== ARR || p.index >= c.count[id]) return -1;
      id = childIds(c, id)[p.index];
    } else {
      if (t !== OBJ) return -1;
      const i = memberIndex(c, id, p.key);
      if (i < 0) return -1;
      id = childIds(c, id)[i];
    }
  }
  return id;
}

export function childrenWindowC(c, parts, from, count) {
  const id = resolveC(c, parts);
  if (id < 0 || (c.type[id] !== OBJ && c.type[id] !== ARR)) return { total: 0, items: [] };
  const total = c.count[id];
  const lo = Math.max(0, from);
  const hi = Math.min(total, lo + Math.max(0, count));
  const ids = childIds(c, id);
  const items = [];
  if (c.type[id] === OBJ) for (let i = lo; i < hi; i++) items.push({ index: i, key: keyOf(c, ids[i]), desc: descC(c, ids[i]) });
  else for (let i = lo; i < hi; i++) items.push({ index: i, desc: descC(c, ids[i]) });
  return { total, items };
}

export function locateC(c, parts) {
  const ancestors = [];
  let id = 0;
  let index = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const t = c.type[id];
    let childIndex;
    if (p.index !== undefined) {
      if (t !== ARR || p.index >= c.count[id]) return null;
      childIndex = p.index;
    } else {
      if (t !== OBJ) return null;
      childIndex = memberIndex(c, id, p.key);
      if (childIndex < 0) return null;
    }
    ancestors.push({ path: formatPath(parts.slice(0, i)), parts: parts.slice(0, i), index: childIndex, size: c.count[id], type: NAMES[t], desc: descC(c, id) });
    id = childIds(c, id)[childIndex];
    index = childIndex;
  }
  return { desc: descC(c, id), ancestors, index, parts };
}

export function atOffsetC(c, offset) {
  if (offset < c.start[0] || offset >= c.end[0]) return null;
  let id = 0;
  const parts = [];
  for (;;) {
    const t = c.type[id];
    if (t !== OBJ && t !== ARR) return { parts, desc: descC(c, id) };
    const ids = childIds(c, id);
    const from = t === OBJ ? c.keyStart : c.start; // a member starts at its key
    let lo = 0, hi = ids.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (from[ids[mid]] <= offset) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    if (idx >= 0 && offset < c.end[ids[idx]]) {
      parts.push(t === OBJ ? { key: keyOf(c, ids[idx]) } : { index: idx });
      id = ids[idx];
      continue;
    }
    return { parts, desc: descC(c, id) };
  }
}

// format() over the compact tree: the same text, byte for byte. A string's
// source literal is copied when it holds no escape and no surrogate (then it is
// exactly what JSON.stringify of its value writes); otherwise it is decoded and
// re-encoded, as format() does.
const RE_ENCODE = /[\\\ud800-\udfff]/;
export function formatC(c, opts = {}) {
  const minify = !!opts.minify;
  const unit = minify ? '' : ' '.repeat(opts.indent ?? 2);
  const pads = [];
  const pad = (d) => pads[d] ?? (pads[d] = '\n' + unit.repeat(d));
  const text = c.text;
  const out = [];
  const str = (s, e) => (RE_ENCODE.test(text.slice(s + 1, e - 1)) ? JSON.stringify(strValue(text, s, e)) : text.slice(s, e));
  walk(0, 0);
  return out.join('');
  function walk(id, d) {
    const t = c.type[id];
    if (t === OBJ || t === ARR) {
      const n = c.count[id];
      if (!n) { out.push(t === OBJ ? '{}' : '[]'); return; }
      out.push(t === OBJ ? '{' : '[');
      let i = 0;
      for (let k = c.first[id]; k >= 0; k = c.next[k], i++) {
        if (!minify) out.push(pad(d + 1));
        if (t === OBJ) { const ks = c.keyStart[k]; out.push(str(ks, strEnd(text, ks)), minify ? ':' : ': '); }
        walk(k, d + 1);
        if (i < n - 1) out.push(',');
      }
      if (!minify) out.push(pad(d));
      out.push(t === OBJ ? '}' : ']');
    } else if (t === STR) out.push(str(c.start[id], c.end[id]));
    else if (t === NUM) out.push(rawOf(c, id));
    else out.push(t === TRUE ? 'true' : t === FALSE ? 'false' : 'null');
  }
}

export function tableWindowC(c, parts, from, count) {
  const id = resolveC(c, parts);
  if (id < 0 || c.type[id] !== ARR) return { columns: [], total: 0, rows: [], isTable: false };
  const ids = childIds(c, id);
  const cols = [];
  const seen = new Set();
  let objCount = 0;
  for (let i = 0; i < Math.min(200, ids.length); i++) {
    const el = ids[i];
    if (c.type[el] !== OBJ) continue;
    objCount++;
    for (let k = c.first[el]; k >= 0; k = c.next[k]) { const key = keyOf(c, k); if (!seen.has(key)) { seen.add(key); cols.push(key); } }
  }
  const columns = objCount ? cols : ['value'];
  const total = c.count[id];
  const lo = Math.max(0, from), hi = Math.min(total, lo + Math.max(0, count));
  const rows = [];
  for (let i = lo; i < hi; i++) rows.push(columns.map((col) => cellC(c, ids[i], col)));
  return { columns, total, rows, isTable: objCount > 0 };
}
function cellC(c, el, col) {
  if (col === 'value' && c.type[el] !== OBJ) return cellText(c, el);
  if (c.type[el] !== OBJ) return '';
  for (let k = c.first[el]; k >= 0; k = c.next[k]) if (keyOf(c, k) === col) return cellText(c, k);
  return '';
}
function cellText(c, id) {
  switch (c.type[id]) {
    case STR: { const v = valueOf(c, id); return v.length > 120 ? v.slice(0, 120) + '…' : v; }
    case NUM: return rawOf(c, id);
    case TRUE: return 'true';
    case FALSE: return 'false';
    case OBJ: return `{${c.count[id]}}`;
    case ARR: return `[${c.count[id]}]`;
    default: return 'null';
  }
}
