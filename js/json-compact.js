// json.place compact parser: a VALID document's tree as flat typed arrays,
// one slot per value, instead of one JS object per node. Strings are not
// decoded and line/col are not stored: both come from the source text on
// demand (a string's range; a binary search of the line-start index). Any
// syntax error throws BAIL and the caller uses the full parser (json-parse.js),
// which recovers and reports every error. Stats and warnings match parse().

export const BAIL = Symbol('bail');
export const OBJ = 1, ARR = 2, STR = 3, NUM = 4, TRUE = 5, FALSE = 6, NUL = 7;
const MAX_DEPTH = 1000;

// Returns { text, len, type, start, end, first, next, count, keyStart,
// lineStarts, nodes, depth, dups } -- dups: [keyStart, key, member id] per repeated key,
// in parse()'s warning order. Throws BAIL.
export function parseCompact(text) {
  const n = text.length;
  let cap = 1024 + (n >> 3);
  let type = new Uint8Array(cap);
  let start = new Uint32Array(cap);
  let end = new Uint32Array(cap);
  let first = new Int32Array(cap); // first child, -1 for none
  let next = new Int32Array(cap); // next sibling, -1 for none
  let count = new Uint32Array(cap); // children
  let keyStart = new Int32Array(cap); // a member's key offset, -1 outside objects
  let len = 0;
  let keys = 0;
  let maxDepth = 0;
  let pos = 0;
  const lines = [0];
  const dups = [];

  function grow() {
    cap *= 2;
    const g = (A, a) => { const b = new A(cap); b.set(a); return b; };
    type = g(Uint8Array, type); start = g(Uint32Array, start); end = g(Uint32Array, end);
    first = g(Int32Array, first); next = g(Int32Array, next); count = g(Uint32Array, count); keyStart = g(Int32Array, keyStart);
  }
  function alloc(t, s) {
    if (len === cap) grow();
    type[len] = t; start[len] = s; first[len] = -1; next[len] = -1; count[len] = 0; keyStart[len] = -1;
    return len++;
  }
  function ws() {
    for (;;) {
      const c = text.charCodeAt(pos);
      if (c === 32 || c === 9 || c === 13) pos++;
      else if (c === 10) { pos++; lines.push(pos); }
      else return;
    }
  }
  // past a string starting at pos (a '"'); true if it holds an escape
  function string() {
    pos++;
    let esc = false;
    for (;;) {
      const c = text.charCodeAt(pos++);
      if (c === 34) return esc;
      if (c === 92) {
        esc = true;
        const d = text.charCodeAt(pos++);
        if (d === 117) {
          for (let i = 0; i < 4; i++) {
            const h = text.charCodeAt(pos++);
            if (!((h >= 48 && h <= 57) || (h >= 65 && h <= 70) || (h >= 97 && h <= 102))) throw BAIL;
          }
        } else if (!(d === 34 || d === 92 || d === 47 || d === 98 || d === 102 || d === 110 || d === 114 || d === 116)) throw BAIL;
      } else if (c < 32 || c !== c) throw BAIL; // a control char, or the end (NaN)
    }
  }
  const digit = (c) => c >= 48 && c <= 57;
  function number() {
    if (text.charCodeAt(pos) === 45) pos++;
    let c = text.charCodeAt(pos);
    if (c === 48) pos++;
    else if (c >= 49 && c <= 57) { pos++; while (digit(text.charCodeAt(pos))) pos++; }
    else throw BAIL;
    if (text.charCodeAt(pos) === 46) {
      pos++;
      if (!digit(text.charCodeAt(pos))) throw BAIL;
      while (digit(text.charCodeAt(pos))) pos++;
    }
    c = text.charCodeAt(pos);
    if (c === 101 || c === 69) {
      pos++;
      c = text.charCodeAt(pos);
      if (c === 43 || c === 45) pos++;
      if (!digit(text.charCodeAt(pos))) throw BAIL;
      while (digit(text.charCodeAt(pos))) pos++;
    }
  }
  function word(w, t) {
    if (!text.startsWith(w, pos)) throw BAIL;
    const id = alloc(t, pos);
    pos += w.length;
    end[id] = pos;
    return id;
  }
  function value(depth) {
    if (depth > maxDepth) maxDepth = depth;
    if (depth > MAX_DEPTH) throw BAIL;
    ws();
    const c = text.charCodeAt(pos);
    if (c === 123) return object(depth);
    if (c === 91) return array(depth);
    if (c === 34) { const id = alloc(STR, pos); string(); end[id] = pos; return id; }
    if (c === 45 || digit(c)) { const id = alloc(NUM, pos); number(); end[id] = pos; return id; }
    if (c === 116) return word('true', TRUE);
    if (c === 102) return word('false', FALSE);
    if (c === 110) return word('null', NUL);
    throw BAIL;
  }
  function object(depth) {
    const id = alloc(OBJ, pos);
    pos++;
    ws();
    if (text.charCodeAt(pos) === 125) { pos++; end[id] = pos; return id; }
    let last = -1;
    let cnt = 0;
    let seen = null;
    let only = null; // the first key, before a Set is needed
    for (;;) {
      ws();
      if (text.charCodeAt(pos) !== 34) throw BAIL;
      const ks = pos;
      const esc = string();
      const ke = pos;
      keys++;
      ws();
      if (text.charCodeAt(pos) !== 58) throw BAIL;
      pos++;
      const v = value(depth + 1);
      keyStart[v] = ks;
      const key = esc ? JSON.parse(text.slice(ks, ke)) : text.slice(ks + 1, ke - 1);
      if (cnt === 0) only = key;
      else {
        if (!seen) { seen = new Set(); seen.add(only); }
        if (seen.has(key)) dups.push([ks, key, v]); else seen.add(key);
      }
      if (last < 0) first[id] = v; else next[last] = v;
      last = v;
      cnt++;
      ws();
      const c = text.charCodeAt(pos);
      if (c === 44) { pos++; continue; }
      if (c === 125) { pos++; break; }
      throw BAIL;
    }
    count[id] = cnt;
    end[id] = pos;
    return id;
  }
  function array(depth) {
    const id = alloc(ARR, pos);
    pos++;
    ws();
    if (text.charCodeAt(pos) === 93) { pos++; end[id] = pos; return id; }
    let last = -1;
    let cnt = 0;
    for (;;) {
      const v = value(depth + 1);
      if (last < 0) first[id] = v; else next[last] = v;
      last = v;
      cnt++;
      ws();
      const c = text.charCodeAt(pos);
      if (c === 44) { pos++; continue; }
      if (c === 93) { pos++; break; }
      throw BAIL;
    }
    count[id] = cnt;
    end[id] = pos;
    return id;
  }

  ws();
  if (pos >= n) throw BAIL;
  value(0);
  ws();
  if (pos !== n) throw BAIL;
  return {
    text, len,
    type: type.slice(0, len), start: start.slice(0, len), end: end.slice(0, len),
    first: first.slice(0, len), next: next.slice(0, len), count: count.slice(0, len), keyStart: keyStart.slice(0, len),
    lineStarts: Uint32Array.from(lines), nodes: len + keys, depth: maxDepth, dups,
  };
}

// 1-based line/col of an offset (col counts UTF-16 units, as parse() does)
export function lineCol(c, offset) {
  const ls = c.lineStarts;
  let lo = 0;
  let hi = ls.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ls[mid] <= offset) lo = mid; else hi = mid - 1; }
  return { line: lo + 1, col: offset - ls[lo] + 1 };
}
