// json.place compact parser: a VALID document's tree as flat typed arrays,
// one slot per value, instead of one JS object per node. Strings are not
// decoded and line/col are not stored: both come from the source text on
// demand (a string's range; a binary search of the line-start index). Any
// syntax error throws BAIL and the caller uses the full parser (json-parse.js),
// which recovers and reports every error. Stats and warnings match parse().

export const BAIL = Symbol('bail');
// a range parse whose value closed somewhere other than the range's end
const SPAN = Symbol('span');
// editCompact's answer when the new text certainly does not parse
export const INVALID = Symbol('invalid');
export const OBJ = 1, ARR = 2, STR = 3, NUM = 4, TRUE = 5, FALSE = 6, NUL = 7;
const MAX_DEPTH = 1000;

// Returns { text, len, type, start, end, first, next, count, keyStart,
// lineStarts, nodes, depth, dups } -- dups: [keyStart, key, member id] per repeated key,
// in parse()'s warning order. Throws BAIL.
// range { from, to, depth }: parse only the one value spanning [from, to)
// (a container, at that depth); lineStarts then lists the lines inside it.
export function parseCompact(text, range = null) {
  const n = range ? range.to : text.length;
  let cap = 1024 + ((n - (range ? range.from : 0)) >> 3);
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
  let pos = range ? range.from : 0;
  const lines = range ? [] : [0];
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

  if (range) {
    value(range.depth);
    if (pos !== n) throw SPAN;
  } else {
    ws();
    if (pos >= n) throw BAIL;
    value(0);
    ws();
    if (pos !== n) throw BAIL;
  }
  return {
    text, len,
    type: type.slice(0, len), start: start.slice(0, len), end: end.slice(0, len),
    first: first.slice(0, len), next: next.slice(0, len), count: count.slice(0, len), keyStart: keyStart.slice(0, len),
    lineStarts: Uint32Array.from(lines), nodes: len + keys, depth: maxDepth, dups,
  };
}

// The tree of `text` (= c.text with [from, to) replaced; to is in c.text),
// re-parsing only the smallest container that holds the change inside its
// brackets and splicing its subtree into the arrays. Ids are preorder, so a
// subtree is one id range, and start rises with id. Equals parseCompact(text);
// INVALID when the text certainly does not parse (the caller goes straight
// to the recovering parser); null when the change is not inside a container
// or that container closes elsewhere (the caller parses the whole text).
export function editCompact(c, text, from, to) {
  const delta = text.length - c.text.length;
  const { type, start, end, first, next, count, keyStart } = c;
  // descend to the deepest container whose brackets enclose [from, to)
  const inside = (v) => (type[v] === OBJ || type[v] === ARR) && start[v] < from && to < end[v];
  if (!c.len || !inside(0)) return null;
  let C = 0, depthC = 0;
  const ancestors = [];
  for (;;) {
    let v = first[C];
    while (v >= 0 && end[v] <= from) v = next[v];
    if (v < 0 || !inside(v)) break;
    ancestors.push(C);
    C = v; depthC++;
  }
  const oldEnd = end[C];
  let sub;
  // A syntax error INSIDE the container (before it closes) is one the whole
  // text has too: a full parse reaches the container in the same state (the
  // text before it is unchanged), with the same depth, and reads the same
  // characters up to the error. A container that closes early or late may
  // have changed the brackets around it: only a full parse can tell.
  try { sub = parseCompact(text, { from: start[C], to: oldEnd + delta, depth: depthC }); } catch (err) {
    if (err === BAIL) return INVALID;
    if (err === SPAN) return null;
    throw err;
  }
  // the old subtree: ids [C, C + oldSize); its keys and deepest value
  let lo = C + 1, hi = c.len;
  while (lo < hi) { const m = (lo + hi) >> 1; if (start[m] < oldEnd) lo = m + 1; else hi = m; }
  const oldSize = lo - C;
  let oldKeys = 0, oldSubDepth = 0;
  const stack = [];
  for (let x = C; x < C + oldSize; x++) {
    while (stack.length && stack[stack.length - 1] <= start[x]) stack.pop();
    const d = depthC + stack.length;
    if (d > oldSubDepth) oldSubDepth = d;
    if (type[x] === OBJ) oldKeys += count[x];
    if (type[x] === OBJ || type[x] === ARR) stack.push(end[x]);
  }
  const newSize = sub.len, diff = newSize - oldSize, len = c.len + diff, tail = C + oldSize;
  const startC = start[C], keyC = keyStart[C], nextC = next[C];
  const shift = (o) => (o >= oldEnd ? o + delta : o); // an offset after the container
  const remap = (id) => (id >= tail ? id + diff : id); // an id after the subtree
  // duplicate keys, in completion order (= order of the member's end): the
  // subtree's own replace the old ones there; the rest keep their places
  // (read from the old arrays, before they change)
  const before = [], after = [];
  for (const d of c.dups) {
    const v = d[2];
    if (v > C && v < tail) continue;
    if (end[v] <= startC) before.push(d);
    else after.push([shift(d[0]), d[1], remap(v)]);
  }
  const dups = before.concat(sub.dups.map(([ks, key, v]) => [ks, key, v + C]), after);
  // The same node count (typing inside a string or a number, mostly) keeps
  // every id: the arrays are updated IN PLACE -- c is consumed -- instead of
  // copying seven arrays of the whole tree.
  const inPlace = diff === 0;
  const T = inPlace ? type : new Uint8Array(len), S = inPlace ? start : new Uint32Array(len), E = inPlace ? end : new Uint32Array(len);
  const F = inPlace ? first : new Int32Array(len), N = inPlace ? next : new Int32Array(len);
  const K = inPlace ? count : new Uint32Array(len), KS = inPlace ? keyStart : new Int32Array(len);
  const y0 = C + newSize;
  if (!inPlace) {
    // before the subtree: earlier values are unchanged (each ends before it, and
    // its first child and next sibling are at most C); after it, every pointer
    // is -1 or another id after it
    T.set(type.subarray(0, C)); S.set(start.subarray(0, C)); E.set(end.subarray(0, C));
    F.set(first.subarray(0, C)); N.set(next.subarray(0, C)); K.set(count.subarray(0, C)); KS.set(keyStart.subarray(0, C));
    T.set(type.subarray(tail), y0); K.set(count.subarray(tail), y0);
    S.set(start.subarray(tail), y0); E.set(end.subarray(tail), y0);
    F.set(first.subarray(tail), y0); N.set(next.subarray(tail), y0); KS.set(keyStart.subarray(tail), y0);
    for (let y = y0; y < len; y++) { if (F[y] >= 0) F[y] += diff; if (N[y] >= 0) N[y] += diff; }
  }
  // only the ancestors end after the subtree, and only they have a next sibling after it
  for (const x of ancestors) { E[x] = end[x] + delta; N[x] = remap(next[x]); }
  // after it, every offset moves by delta
  if (delta) for (let y = y0; y < len; y++) { S[y] += delta; E[y] += delta; if (KS[y] >= 0) KS[y] += delta; }
  // the new subtree, ids moved up by C; its root keeps its key and next sibling
  T.set(sub.type, C); S.set(sub.start, C); E.set(sub.end, C); K.set(sub.count, C); KS.set(sub.keyStart, C);
  for (let i = 0; i < newSize; i++) { const f = sub.first[i], nx = sub.next[i]; F[C + i] = f < 0 ? f : f + C; N[C + i] = nx < 0 ? nx : nx + C; }
  KS[C] = keyC; N[C] = remap(nextC);
  // line starts: those before the container, its own, those after it moved
  // (in place too when the container keeps its line count)
  const ls = c.lineStarts, sl = sub.lineStarts;
  const firstAbove = (o, i, j) => { while (i < j) { const m = (i + j) >> 1; if (ls[m] <= o) i = m + 1; else j = m; } return i; };
  const a = firstAbove(startC, 0, ls.length), b = firstAbove(oldEnd, a, ls.length);
  let L = ls;
  if (b - a === sl.length) L.set(sl, a);
  else { L = new Uint32Array(a + sl.length + ls.length - b); L.set(ls.subarray(0, a)); L.set(sl, a); L.set(ls.subarray(b), a + sl.length); }
  if (delta) for (let j = a + sl.length; j < L.length; j++) L[j] += delta;
  // depth: the new subtree's, unless the old deepest value was outside it
  let depth;
  if (sub.depth >= c.depth || oldSubDepth < c.depth) depth = Math.max(sub.depth, c.depth);
  else {
    depth = 0; stack.length = 0;
    for (let x = 0; x < len; x++) {
      while (stack.length && stack[stack.length - 1] <= S[x]) stack.pop();
      if (stack.length > depth) depth = stack.length;
      if (T[x] === OBJ || T[x] === ARR) stack.push(E[x]);
    }
  }
  const nodes = c.nodes - oldSize - oldKeys + sub.nodes;
  return { text, len, type: T, start: S, end: E, first: F, next: N, count: K, keyStart: KS, lineStarts: L, nodes, depth, dups };
}

// 1-based line/col of an offset (col counts UTF-16 units, as parse() does)
export function lineCol(c, offset) {
  const ls = c.lineStarts;
  let lo = 0;
  let hi = ls.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ls[mid] <= offset) lo = mid; else hi = mid - 1; }
  return { line: lo + 1, col: offset - ls[lo] + 1 };
}
