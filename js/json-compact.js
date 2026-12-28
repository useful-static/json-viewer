// json.place compact parser: a VALID document's tree as flat typed arrays,
// one slot per value, instead of one JS object per node. Strings are not
// decoded and line/col are not stored: both come from the source text on
// demand (a string's range; a binary search of the line-start index). Any
// syntax error throws BAIL and the caller uses the full parser (json-parse.js),
// which recovers and reports every error. Stats and warnings match parse().
import { oddEnd, oddMsg, hashText, slipValue, slipKey, quotedKeyEnd, quotedValueEnd, sqLook, unquoteKey, unquoteValue, slipAfter, slipCloser, slipEnd, keyAhead, COLON_MSG, COMMA_MSG, EQUALS_MSG, NEWLINE_MSG, OPEN_OBJECT, OPEN_ARRAY } from './json-parse.js';
// (a character the eye does not see -- a no-break space, a zero-width one, a
// BOM mid-text -- named by its code point: the message showed '" "' or '""b""')
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}   -   　ᅟᅠㅤﾠ]/u;
const UNSEEN_NAME = { 0xa0: 'no-break space', 0xfeff: 'byte order mark', 0x200b: 'zero-width space', 0x200c: 'zero-width non-joiner', 0x200d: 'zero-width joiner', 0x2028: 'line separator', 0x2029: 'paragraph separator', 0x3000: 'ideographic space', 0xad: 'soft hyphen' };
const showUnseen = (s) => (UNSEEN.test(s) ? [...s].map((c) => { if (!UNSEEN.test(c)) return c; const cp = c.codePointAt(0); return `<U+${cp.toString(16).toUpperCase().padStart(4, '0')}${UNSEEN_NAME[cp] ? ' ' + UNSEEN_NAME[cp] : ''}>`; }).join('') : s);

export const BAIL = Symbol('bail');
// a range parse whose value closed somewhere other than the range's end
const SPAN = Symbol('span');
// editCompact's answer when the new text certainly does not parse
export const INVALID = Symbol('invalid');
export const OBJ = 1, ARR = 2, STR = 3, NUM = 4, TRUE = 5, FALSE = 6, NUL = 7;
const MAX_DEPTH = 1000;
const READ = -2, DONE = -1; // (parseLoose: what an open container has next)
const COMMENT_MSG = 'a comment: JSON has none (Repair takes them out)'; // (as json-parse.js / json-compact.js says it: the same words)
const SMALL = 16; // keys an object compares in place before it takes a Set

// Returns { text, len, type, start, end, first, next, count, keyStart,
// lineStarts, nodes, depth, dups } -- dups: [keyStart, key, member id] per repeated key,
// in parse()'s warning order. Throws BAIL.
// range { from, to, depth }: parse only the one value spanning [from, to)
// (a container, at that depth); lineStarts then lists the lines inside it.
export function parseCompact(text, range = null) {
  const n = range ? range.to : text.length;
  // sized for the text read (a run: up to its stop, not the array's end); grows
  let cap = 1024 + (((range && range.run && range.run.stop >= 0 ? range.run.stop : n) - (range ? range.from : 0)) >> 3);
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
  // line starts, in a typed buffer that doubles (a formatted text has one per ~14 chars)
  let lines = new Uint32Array(range ? 256 : 1024), nLines = 0;
  if (!range) lines[nLines++] = 0;
  const dups = [];
  let kSpan = new Int32Array(256), kTop = 0; // key spans of the open small objects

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
  // white space: one compare when there is none (small enough to inline), the
  // loop only when there is
  function ws() { if (text.charCodeAt(pos) <= 32) skip(); }
  function skip() {
    for (let c = text.charCodeAt(pos); c <= 32; c = text.charCodeAt(pos)) {
      if (c === 32 || c === 9 || c === 13) pos++;
      else if (c === 10) {
        pos++;
        if (nLines === lines.length) { const g = new Uint32Array(nLines * 2); g.set(lines); lines = g; }
        lines[nLines++] = pos;
        while (text.charCodeAt(pos) === 32) pos++; // the indent
      } else return;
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
    // Duplicate keys: while the object is small and no key has an escape,
    // each key's text is compared with the earlier ones in place (its span
    // [ks, ke) kept on a stack shared by the nested objects) -- no string per
    // key, no Set; past SMALL keys, or at an escape (two spellings of one
    // key), a Set of the decoded keys takes over.
    let seen = null;
    const k0 = kTop;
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
      if (!seen && (esc || cnt === SMALL)) {
        seen = new Set();
        for (let i = k0; i < kTop; i += 2) seen.add(text.slice(kSpan[i] + 1, kSpan[i + 1] - 1));
        kTop = k0;
      }
      if (seen) {
        const key = esc ? JSON.parse(text.slice(ks, ke)) : text.slice(ks + 1, ke - 1);
        if (seen.has(key)) dups.push([ks, key, v]); else seen.add(key);
      } else {
        const kl = ke - ks;
        let dup = false;
        for (let i = k0; i < kTop && !dup; i += 2) {
          const s = kSpan[i];
          if (kSpan[i + 1] - s !== kl) continue;
          let q = 1;
          while (q < kl && text.charCodeAt(s + q) === text.charCodeAt(ks + q)) q++;
          dup = q === kl;
        }
        if (dup) dups.push([ks, text.slice(ks + 1, ke - 1), v]);
        else {
          // (kTop never passes SMALL pairs a level, so the stack only grows with depth)
          if (kTop + 2 > kSpan.length) { const g = new Int32Array(kSpan.length * 2); g.set(kSpan); kSpan = g; }
          kSpan[kTop++] = ks; kSpan[kTop++] = ke;
        }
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
    kTop = k0;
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

  try { return finish(); } finally { reach = pos; }
  function finish() {
  let top = null;
  if (range && range.run && range.run.obj) {
    // a run of object members, as the array's run below: from a member's key
    // (or just past '{' when atOpen) to `stop`, the next unchanged member's
    // key -- or, stop -1, through the '}' ending exactly at `to`. Its keys
    // decoded (top.keys): the edit checks them against the object's others.
    const { stop, atOpen } = range.run;
    let tf = -1, last = -1, cnt = 0, closed = false;
    const runKeys = [];
    if (atOpen) { ws(); if (text.charCodeAt(pos) === 125) { pos++; closed = true; } }
    while (!closed) {
      ws();
      if (stop >= 0) { if (pos === stop) break; if (pos > stop) throw SPAN; }
      if (text.charCodeAt(pos) !== 34) throw BAIL;
      const ks = pos;
      const esc = string();
      const ke = pos;
      keys++;
      ws();
      if (text.charCodeAt(pos) !== 58) throw BAIL;
      pos++;
      const v = value(range.depth);
      keyStart[v] = ks;
      runKeys.push(esc ? JSON.parse(text.slice(ks, ke)) : text.slice(ks + 1, ke - 1));
      if (last < 0) tf = v; else next[last] = v;
      last = v; cnt++;
      ws();
      const ch = text.charCodeAt(pos);
      if (ch === 44) { pos++; continue; }
      if (ch === 125) { pos++; closed = true; break; }
      throw BAIL;
    }
    if (closed ? stop >= 0 || pos !== n : false) throw SPAN;
    top = { first: tf, last, count: cnt, end: pos, keys: runKeys };
  } else if (range && range.run) {
    // a run of array elements (range.depth is theirs), read as the array's
    // loop reads them from `from` (an element start, or just past '[' when
    // atOpen) to `stop` (the next unchanged element's start, at the loop's
    // top) -- or, stop -1, through the array's ']' ending exactly at `to`.
    // SPAN when the elements do not end there: the run changed the structure.
    const { stop, atOpen } = range.run;
    let tf = -1, last = -1, cnt = 0, closed = false;
    if (atOpen) { ws(); if (text.charCodeAt(pos) === 93) { pos++; closed = true; } }
    while (!closed) {
      ws();
      if (stop >= 0) { if (pos === stop) break; if (pos > stop) throw SPAN; }
      const v = value(range.depth);
      if (last < 0) tf = v; else next[last] = v;
      last = v; cnt++;
      ws();
      const ch = text.charCodeAt(pos);
      if (ch === 44) { pos++; continue; }
      if (ch === 93) { pos++; closed = true; break; }
      throw BAIL;
    }
    if (closed ? stop >= 0 || pos !== n : false) throw SPAN;
    top = { first: tf, last, count: cnt, end: pos };
  } else if (range) {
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
    lineStarts: lines.slice(0, nLines), nodes: len + keys, depth: maxDepth, dups, ...(top && { top }),
  };
  }
}
// where the last parse stopped (returned or threw): editCompact tells a parse
// that failed for the end of its window from one that failed inside it
let reach = 0;

// The tree of `text` (= c.text with [from, to) replaced; to is in c.text),
// re-parsing only the smallest container that holds the change inside its
// brackets and splicing its subtree into the arrays. Ids are preorder, so a
// subtree is one id range, and start rises with id. Equals parseCompact(text);
// INVALID when the text certainly does not parse (the caller goes straight
// to the recovering parser); null when the change is not inside a container
// or that container closes elsewhere (the caller parses the whole text).
//
// Syntax errors splice too, in the old tree (parseLoose's) or the new text:
// the recovery reads left to right, so it reaches the container in the same
// state, reads it with nothing around it mattering (valid text exactly as the
// strict parser does; else its own recovery, parseLoose's range mode) and --
// the container closing at the same bracket -- goes on past it as before. The
// errors raised inside the old container are replaced by the new text's (each
// error knows where the parse was when it was raised); those after it move.
// Equals parseLoose(text) when an error is left, else parseCompact(text).
// INVALID then means the new container text neither parses nor recovers to
// the same closing bracket.
// for the tests: splices of a run of array elements; parses in a window cut
// short of the text's end, and those run again on the whole text
// (moved: edits that changed the node count in arrays with room for it;
// grew: those that added nodes)
export const editStats = { runs: 0, cut: 0, again: 0, moved: 0, grew: 0 };
// pad: chars a parse window reaches past where the parse must end (the tests
// cut windows short with a few)
export const editWindow = { pad: 1 << 16 };
const WINDOW_LOOK = 8; // the most a parse reads ahead of where it stops ('Infinity')
// a range parse's tree, read in a window starting at offset d: its offsets in the whole text
// (the ',' after a value ending at a, past spaces)
const commaAfter = (text, a) => { let i = a; for (let ch = text.charCodeAt(i); ch === 32 || ch === 9 || ch === 10 || ch === 13; ch = text.charCodeAt(++i)); return i; };
function moveBy(s, d) {
  if (!d) return s;
  const { start, end, keyStart, lineStarts } = s;
  for (let i = 0; i < s.len; i++) { start[i] += d; end[i] += d; if (keyStart[i] >= 0) keyStart[i] += d; }
  for (let i = 0; i < lineStarts.length; i++) lineStarts[i] += d;
  if (s.dups) for (const x of s.dups) x[0] += d;
  if (s.errors) { for (const e of s.errors) e.offset += d; for (const m of s.errMeta) m.emit += d; }
  return s;
}
// a key's value, from its opening quote (escapes decoded)
function keyAt(t, ks) {
  let i = ks + 1, esc = false;
  for (;;) { const ch = t.charCodeAt(i); if (ch === 92) { esc = true; i += 2; continue; } if (ch === 34 || i >= t.length) break; i++; }
  const raw = t.slice(ks, i + 1);
  return esc ? JSON.parse(raw) : raw.slice(1, -1);
}
// a member's key: a recovered tree's own for a key it recovered (null: none)
const memberKey = (c, v) => (c.keys && c.keys.has(v) ? c.keys.get(v) : keyAt(c.text, c.keyStart[v]));
// each key's count among object C's members (none for no key)
function keyCounts(c, C) {
  const m = new Map();
  for (let v = c.first[C]; v >= 0; v = c.next[v]) { const k = memberKey(c, v); if (k !== null) m.set(k, (m.get(k) || 0) + 1); }
  return m;
}
export function editCompact(c, text, from, to) {
  settle(c); // (a shift still held from the edit before: applied, the tree read as it is)
  const delta = text.length - c.text.length;
  // The parsers read one flat string; text may be a PieceText (piece-text.js),
  // whose flat copy costs the whole text. So a parse reads a window: from its
  // start to editWindow.pad past where it must end (a run's stop, else
  // rng.to), cut from the pieces, its offsets moved back after.
  // A parse that succeeds reads nothing past that end, so in the window it is
  // the whole text's. One that fails within WINDOW_LOOK of a cut short of the text's end may have
  // failed for the cut: it runs again on the whole text (as it does without
  // a window, and the outcome is the same).
  let whole = null;
  const parseAt = (P, rng) => {
    const N = text.length;
    const e = rng.run && rng.run.stop >= 0 ? rng.run.stop : rng.to;
    const w0 = rng.from, w1 = Math.min(N, e + editWindow.pad);
    const w = text.slice(w0, w1);
    const r = { from: 0, to: rng.to - w0, depth: rng.depth };
    if (rng.run) r.run = { ...rng.run, stop: rng.run.stop >= 0 ? rng.run.stop - w0 : -1, comma: rng.run.comma - w0 }; // (comma: before the window -- a trailing comma's place)
    if (w1 < N) editStats.cut++;
    const again = () => w1 < N && reach + WINDOW_LOOK >= w.length;
    const onWhole = () => { editStats.again++; return P(whole ??= String(text), rng); };
    let s;
    try { s = P(w, r); } catch (err) {
      if ((err !== BAIL && err !== SPAN) || !again()) throw err;
      return onWhole();
    }
    if (!s && again()) return onWhole();
    return s && moveBy(s, w0);
  };
  const { type, start, end, first, next, count, keyStart } = c;
  const loose = !!c.errors;
  if (loose && c.depth >= MAX_DEPTH) return null; // a value past the limit is not in its depth
  if (loose && c.errorsCut) return null; // (its error list is cut: a re-parse counts them again)
  // in a recovered tree, a container the text ended inside has no closing bracket
  const open = loose ? new Set(c.errors.filter((e) => e.severity === 'error' && /^unterminated (object|array):/.test(e.message)).map((e) => e.offset)) : null;
  // descend to the deepest container whose brackets enclose [from, to)
  const inside = (v) => (type[v] === OBJ || type[v] === ARR) && start[v] < from && to < end[v] && !(open && open.has(start[v]));
  if (c.frail) return null; // (a container closed by what follows it: an edit there changes it -- all of it read again)
  // (a "#" text that ends with its line, read by the lines after it: an edit from its "#" to the end of what was looked at, or
  // one that has it read again by a range alone -- all of it; any other leaves it as it was)
  const wide = c.wide || null, wideIn = (a, b) => !!wide && wide.some(([s]) => s >= a && s < b);
  if (wide && wide.some(([a, b]) => from <= b && to >= a)) return null;
  // (at an odd space, whose run is one problem with its count: part of it before what is read again was listed twice)
  if (loose && /[\u00a0\u00ad\u1680\u180e\u2000-\u200d\u2028\u2029\u202f\u205f\u2060\u3000\ufeff]/.test(text.slice(Math.max(0, from - 1), from) + text.slice(to + text.length - c.text.length, to + text.length - c.text.length + 1))) return null;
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
  // ids after x's subtree start at its tail (start rises with id)
  const tailOf = (x) => { let lo = x + 1, hi = c.len; const e = end[x]; while (lo < hi) { const m = (lo + hi) >> 1; if (start[m] < e) lo = m + 1; else hi = m; } return lo; };
  // What is re-parsed and replaced: the old ids [A, B), the values that
  // start in the old offsets [R0, R1), by sub (its ids moved up by A).
  let A, B, R0, R1, sub = null, subLoose = false, run = null;
  let objKeys = null; // (an object run's key counts, carried to the new tree)
  // In an array, only the elements around the edit: each element is read the
  // same way wherever the loop is (at its top, past '[' or a ',', whitespace
  // skipped), so from the last element starting at or before the edit, a
  // parse that is back at the loop's top exactly where the first element
  // after the edit now starts goes on as before; with none after, one that
  // closes the array at its old ']'. Typing between, into or over elements
  // of a large array then costs those elements, not the array.
  if (type[C] === ARR) {
    // p: the last element starting at or before the edit that the array's
    // start or a plain ',' led to. (One that recovery reached by skipping bad
    // text after the element before it is not: that skip reads on from there,
    // so what the edit changed decides where it stops. In a valid tree every
    // element is led to by a plain ','.)
    const plainComma = (a, b) => {
      let i = a, ch = c.text.charCodeAt(i);
      while (ch === 32 || ch === 9 || ch === 10 || ch === 13) ch = c.text.charCodeAt(++i);
      if (ch !== 44) return false;
      ch = c.text.charCodeAt(++i);
      while (ch === 32 || ch === 9 || ch === 10 || ch === 13) ch = c.text.charCodeAt(++i);
      return i === b;
    };
    let prev = -1, p = -1, last = -1, v = first[C];
    while (v >= 0 && start[v] <= from) {
      if (last < 0 || !loose || plainComma(end[last], start[v])) { p = v; prev = last; }
      last = v; v = next[v];
    }
    let j = v, pj = last;
    while (j >= 0 && start[j] < to) { pj = j; j = next[j]; }
    // (in a recovered tree the first element kept after the run must be led
    // to by a plain ",", as the one before it is: else the error its
    // predecessor's tail raised -- at j's start, R1 -- is kept for an element
    // re-read or gone: [[]}] with "[]" deleted listed two errors, not one)
    while (j >= 0 && loose && pj >= 0 && !plainComma(end[pj], start[j])) { pj = j; j = next[j]; }
    const atOpen = p < 0;
    let oldTop = 0;
    for (let x = atOpen ? first[C] : p; x >= 0 && x !== j; x = next[x]) oldTop++;
    const r0 = atOpen ? start[C] + 1 : start[p], r1 = j >= 0 ? start[j] : oldEnd;
    // the recovery tells a ']' right after a plain ',' (a trailing comma)
    // from one right after '[' (an empty array)
    const afterComma = prev >= 0;
    // (the ',' the run starts after: before the parse window, the place a trailing comma is said at)
    const comma = afterComma ? commaAfter(c.text, end[prev]) : -1;
    if (wideIn(r0, r1)) return null;
    const rng = { from: r0, to: oldEnd + delta, depth: depthC + 1, run: { stop: j >= 0 ? start[j] + delta : -1, atOpen, afterComma, comma } };
    let s = null, sl = false;
    try { s = parseAt(parseCompact, rng); } catch (err) {
      if (err === BAIL) { s = parseAt(parseLoose, rng); sl = true; if (s && s.depth >= MAX_DEPTH) s = null; }
      else if (err !== SPAN) throw err;
    }
    if (s) { sub = s; subLoose = sl; A = atOpen ? C + 1 : p; B = j >= 0 ? j : tailOf(C); R0 = r0; R1 = r1; run = { prev, j, oldTop }; editStats.runs++; }
  }
  // In a valid object, the members around the edit, as an array's elements
  // above -- read from the last member whose key starts at or before the edit
  // to the key of the first after it -- when no key the run had or has is
  // any other member's: then no repeated key (a warning, on the later one)
  // changes outside it. (Else, and in a recovered tree, the whole object.)
  // Each key's count in the object is kept with the tree (objKeys) while
  // edits stay in it: the first edit there reads its keys, the next ones
  // only the run's.
  else if (type[C] === OBJ) {
    // (recovered: as the array's -- the run's first member and the first
    // after it each led to by a plain ","; a recovered key, its tree's)
    const plainComma = (a, b) => {
      let i = a, ch = c.text.charCodeAt(i);
      while (ch === 32 || ch === 9 || ch === 10 || ch === 13) ch = c.text.charCodeAt(++i);
      if (ch !== 44) return false;
      ch = c.text.charCodeAt(++i);
      while (ch === 32 || ch === 9 || ch === 10 || ch === 13) ch = c.text.charCodeAt(++i);
      return i === b;
    };
    // (the walk keeps the last RING members; the one to start from is the
    // latest a plain ',' led to, checked from the end back -- none among them
    // in a recovered tree, and the object is read whole)
    const RING = 64, ring = new Int32Array(RING + 1);
    let seenN = 0, last = -1, v = first[C];
    while (v >= 0 && keyStart[v] <= from) { ring[seenN++ % (RING + 1)] = v; last = v; v = next[v]; }
    let prev = -1, p = -1, ok = true;
    for (let i = seenN - 1; i >= Math.max(0, seenN - RING); i--) {
      const x = ring[i % (RING + 1)], before = i > 0 ? ring[(i - 1) % (RING + 1)] : -1;
      if (before < 0 || !loose || plainComma(end[before], keyStart[x])) { p = x; prev = before; break; }
      if (i === Math.max(0, seenN - RING)) ok = false;
    }
    let j = v, pj = last;
    while (j >= 0 && keyStart[j] < to) { pj = j; j = next[j]; }
    while (j >= 0 && loose && pj >= 0 && !plainComma(end[pj], keyStart[j])) { pj = j; j = next[j]; }
    const atOpen = p < 0;
    let oldTop = 0;
    const oldKeys = [];
    if (ok) for (let x = atOpen ? first[C] : p; x >= 0 && x !== j; x = next[x]) { oldTop++; oldKeys.push(memberKey(c, x)); }
    const r0 = atOpen ? start[C] + 1 : keyStart[p], r1 = j >= 0 ? keyStart[j] : oldEnd;
    if (ok && wideIn(r0, r1)) return null;
    const rng = { from: r0, to: oldEnd + delta, depth: depthC + 1, run: { obj: true, stop: j >= 0 ? keyStart[j] + delta : -1, atOpen, afterComma: prev >= 0, comma: prev >= 0 ? commaAfter(c.text, end[prev]) : -1 } };
    let s = null, sl = false;
    if (ok) try { s = parseAt(parseCompact, rng); } catch (err) {
      if (err === BAIL && loose) { s = parseAt(parseLoose, rng); sl = true; if (s && s.depth >= MAX_DEPTH) s = null; }
      else if (err !== BAIL && err !== SPAN) throw err;
    }
    if (s) {
      // (taken off the old tree: the counts change for the new one, and an old
      // tree used again -- an undo -- counts its keys afresh)
      // The run's keys as they were, and no repeated key among the run's
      // members (none listed, or warned of, at their keys): no repeat
      // changes, and the keys need no counting -- a value typed into.
      const held = c.objKeys && c.objKeys.id === C ? c.objKeys.counts : null;
      c.objKeys = null;
      let free, counts = held;
      const sameKeys = oldKeys.length === s.top.keys.length && oldKeys.every((k, i) => k === s.top.keys[i]);
      if (sameKeys) {
        const ks = new Set();
        for (let x = atOpen ? first[C] : p; x >= 0 && x !== j; x = next[x]) ks.add(keyStart[x]);
        free = loose ? !c.errors.some((e) => ks.has(e.offset) && e.message.startsWith('duplicate key')) : !(c.dups || []).some((d) => ks.has(d[0]));
      }
      if (!free) {
        counts = counts || keyCounts(c, C);
        const runKeys = s.top.keys.filter((k) => k !== null), was = new Set(oldKeys.filter((k) => k !== null)), now = new Set(runKeys);
        free = now.size === runKeys.length && [...was].every((k) => counts.get(k) === 1) && runKeys.every((k) => (counts.get(k) ?? 0) === (was.has(k) ? 1 : 0));
        if (free) { for (const k of was) counts.delete(k); for (const k of now) counts.set(k, 1); }
      }
      if (free) {
        if (counts) objKeys = { id: C, counts };
        sub = s; subLoose = sl; A = atOpen ? C + 1 : p; B = j >= 0 ? j : tailOf(C); R0 = r0; R1 = r1; run = { prev, j, oldTop }; editStats.objRuns = (editStats.objRuns || 0) + 1;
      }
    }
  }
  // Else the whole container. A syntax error INSIDE it (before it closes)
  // is one the whole text has too: a full parse reaches the container in the
  // same state (the text before it is unchanged), with the same depth, and
  // reads the same characters up to the error. A container that closes early
  // or late may have changed the brackets around it: only a full parse can
  // tell. Then the container's own recovery: a whole-text parse reads it the
  // same way (nothing inside a container depends on the ones around it until
  // it closes), so when it closes at the same bracket it splices like valid text.
  if (!sub) {
    if (wideIn(start[C], oldEnd)) return null;
    try { sub = parseAt(parseCompact, { from: start[C], to: oldEnd + delta, depth: depthC }); } catch (err) {
      if (err === SPAN) return null;
      if (err !== BAIL) throw err;
      sub = parseAt(parseLoose, { from: start[C], to: oldEnd + delta, depth: depthC });
      if (!sub || sub.depth >= MAX_DEPTH) return INVALID; // (a value past the limit is not in its depth)
      subLoose = true;
    }
    A = C; B = tailOf(C); R0 = start[C]; R1 = oldEnd;
  }
  // the old values: what they counted in nodes (values but not error nodes,
  // and quoted keys -- not C's own, which stays) and the deepest of them
  const oldSize = B - A;
  let oldCounted = 0, oldSubDepth = 0;
  const stack = [];
  const d0 = run ? depthC + 1 : depthC;
  for (let x = A; x < B; x++) {
    while (stack.length && stack[stack.length - 1] <= start[x]) stack.pop();
    const d = d0 + stack.length;
    if (d > oldSubDepth) oldSubDepth = d;
    if (type[x] !== ERR) oldCounted++;
    if ((run || x > C) && keyStart[x] >= 0 && c.text.charCodeAt(keyStart[x]) === 34) oldCounted++;
    if (type[x] === OBJ || type[x] === ARR) stack.push(end[x]);
  }
  const newSize = sub.len, diff = newSize - oldSize, len = c.len + diff;
  const keyC = keyStart[C], nextC = next[C], countC = count[C];
  const shift = (o) => (o >= R1 ? o + delta : o); // an offset after the replaced text
  const remap = (id) => (id >= B ? id + diff : id); // an id after the replaced ones
  const replaced = (id) => id >= A && id < B && (run || id !== C); // (C itself stays a member)
  // duplicate keys, in completion order (= order of the member's end): the
  // subtree's own replace the old ones there; the rest keep their places
  // (read from the old arrays, before they change)
  let dups = [], errs = null, vals = null, keys = null;
  if (!loose && !subLoose) {
    const before = [], after = [];
    for (const d of c.dups) {
      const v = d[2];
      if (replaced(v)) continue;
      if (end[v] <= R0) before.push(d);
      else after.push([shift(d[0]), d[1], remap(v)]);
    }
    dups = before.concat(sub.dups.map(([ks, key, v]) => [ks, key, v + A]), after);
  } else {
    // errors (a valid tree's are its duplicate keys, each raised as its
    // member ends), by where they were raised: before the container (kept),
    // inside it (replaced by the new text's), after it (moved); recovered
    // values and keys: the rest moved with their ids, the new text's added
    const asErrs = (ds, ends, base) => ds.map(([ks, key, v]) => [{ message: `duplicate key "${key}"`, offset: ks, severity: 'warning' }, { emit: ends[v], member: v + base, key }]);
    const old = loose ? c.errors.map((e, i) => [e, c.errMeta[i]]) : asErrs(c.dups, end, 0);
    const mine = subLoose ? sub.errors.map((e, i) => { const m = sub.errMeta[i], mm = { emit: m.emit, member: m.member < 0 ? -1 : m.member + A }; if (m.key !== undefined) mm.key = m.key; return [e, mm]; }) : asErrs(sub.dups, sub.end, A);
    errs = [];
    let i = 0;
    // (raised at a run's first element start: by that element, re-read; at
    // a container's start: before it)
    for (; i < old.length && (run ? old[i][1].emit < R0 : old[i][1].emit <= R0); i++) errs.push(old[i]);
    while (i < old.length && old[i][1].emit < R1) i++;
    for (const x of mine) errs.push(x);
    for (; i < old.length; i++) {
      const [e, m] = old[i];
      const mm = { emit: m.emit + delta, member: m.member < 0 ? -1 : remap(m.member) };
      if (m.key !== undefined) mm.key = m.key;
      errs.push([{ ...e, offset: shift(e.offset) }, mm]);
    }
    const moved = (mp, keepC) => { const out = new Map(); if (mp) for (const [id, v] of mp) { if (replaced(id) || (id === C && !run && !keepC)) continue; out.set(remap(id), v); } return out; };
    vals = moved(c.vals, false); keys = moved(c.keys, true);
    // (a whole container's root key is C's, kept above)
    if (subLoose) { for (const [id, v] of sub.vals) vals.set(id + A, v); for (const [id, v] of sub.keys) if (run || id > 0) keys.set(id + A, v); }
    // (past the cap a fresh parse keeps the first LOOSE_ERR_CAP and counts the
    // rest: it is that, not a list growing with every edit -- c is untouched yet)
    if (errs.length > LOOSE_ERR_CAP) return null;
  }
  // The same node count (typing inside a string or a number, mostly) keeps
  // every id: the arrays are updated IN PLACE -- c is consumed -- instead of
  // copying seven arrays of the whole tree.
  // So does a new node count when the arrays have room for it (an edit's new
  // arrays are made with room to spare; the ids after the replaced ones move
  // within them). Only past len is an array's length more than the tree's:
  // every reader stops at len.
  // (each array's own length: a formatted tree shares type/first/next/count
  // with the tree it was written from, but its start/end/keyStart are new)
  const room = Math.min(type.length, start.length, end.length, first.length, next.length, count.length, keyStart.length);
  const inPlace = diff === 0 || room >= len;
  const cap = inPlace ? 0 : len + (len >> 3) + 1024;
  const T = inPlace ? type : new Uint8Array(cap), S = inPlace ? start : new Uint32Array(cap), E = inPlace ? end : new Uint32Array(cap);
  const F = inPlace ? first : new Int32Array(cap), N = inPlace ? next : new Int32Array(cap);
  const K = inPlace ? count : new Uint32Array(cap), KS = inPlace ? keyStart : new Int32Array(cap);
  const y0 = A + newSize, n0 = c.len;
  if (!inPlace) {
    // before the replaced ids: earlier values are unchanged (each ends before
    // them, and its first child and next sibling are at most A -- but the
    // links fixed below); after them, every pointer is -1 or another id after
    T.set(type.subarray(0, A)); S.set(start.subarray(0, A)); E.set(end.subarray(0, A));
    F.set(first.subarray(0, A)); N.set(next.subarray(0, A)); K.set(count.subarray(0, A)); KS.set(keyStart.subarray(0, A));
    T.set(type.subarray(B, n0), y0); K.set(count.subarray(B, n0), y0);
    S.set(start.subarray(B, n0), y0); E.set(end.subarray(B, n0), y0);
    F.set(first.subarray(B, n0), y0); N.set(next.subarray(B, n0), y0); KS.set(keyStart.subarray(B, n0), y0);
  } else if (diff) {
    editStats.moved++;
    if (diff > 0) editStats.grew++;
    T.copyWithin(y0, B, n0); K.copyWithin(y0, B, n0); S.copyWithin(y0, B, n0); E.copyWithin(y0, B, n0);
    F.copyWithin(y0, B, n0); N.copyWithin(y0, B, n0); KS.copyWithin(y0, B, n0);
  }
  if (diff) for (let y = y0; y < len; y++) { if (F[y] >= 0) F[y] += diff; if (N[y] >= 0) N[y] += diff; }
  // only the containers around the replaced text end after it, and only they
  // have a next sibling after it (a run's array is one of them)
  for (const x of ancestors) { E[x] = end[x] + delta; N[x] = remap(next[x]); }
  if (run) { E[C] = oldEnd + delta; N[C] = remap(nextC); }
  // after it, every offset moves by delta
  // (held, not applied: every id from y0 on reads delta more -- shift, below;
  // the loop over the whole tree was ~11 ms at 3 M nodes, every keystroke)
  const nodeShift = delta && y0 < len ? { y0, d: delta } : null;
  // the new values, ids moved up by A
  T.set(sub.type, A); S.set(sub.start, A); E.set(sub.end, A); K.set(sub.count, A); KS.set(sub.keyStart, A);
  for (let i = 0; i < newSize; i++) { const f = sub.first[i], nx = sub.next[i]; F[A + i] = f < 0 ? f : f + A; N[A + i] = nx < 0 ? nx : nx + A; }
  if (!run) { KS[C] = keyC; N[C] = remap(nextC); } // the container keeps its key and next sibling
  else {
    // the run's elements between the one before it (or the array's start)
    // and the first unchanged one (or none)
    const top = sub.top, after = run.j >= 0 ? remap(run.j) : -1;
    if (top.last >= 0) N[A + top.last] = after;
    const head = top.first >= 0 ? top.first + A : after;
    if (A === C + 1) F[C] = head; else N[run.prev] = head;
    K[C] = countC - run.oldTop + top.count;
  }
  // line starts: those before the replaced text, its own, those after it
  // moved (in place too when it keeps its line count)
  const ls = c.lineStarts, sl = sub.lineStarts;
  const firstAbove = (o, i, j) => { while (i < j) { const m = (i + j) >> 1; if (ls[m] <= o) i = m + 1; else j = m; } return i; };
  const a = firstAbove(R0, 0, ls.length), b = firstAbove(R1, a, ls.length);
  let L = ls;
  if (b - a === sl.length) L.set(sl, a);
  else { L = new Uint32Array(a + sl.length + ls.length - b); L.set(ls.subarray(0, a)); L.set(sl, a); L.set(ls.subarray(b), a + sl.length); }
  const lineShift = delta && a + sl.length < L.length ? { j0: a + sl.length, ld: delta } : null; // (held too: ~9 ms at 4 M lines)
  // depth: the new subtree's, unless the old deepest value was outside it
  let depth;
  if (sub.depth >= c.depth || oldSubDepth < c.depth) depth = Math.max(sub.depth, c.depth);
  else {
    // (the scan reads every offset: the held shift applied first)
    if (nodeShift) { applyNodes(S, E, KS, nodeShift.y0, len, nodeShift.d); nodeShift.y0 = len; }
    // it can only have fallen: the first value still at the old depth ends
    // the scan (in most documents one comes early)
    depth = 0; stack.length = 0;
    for (let x = 0; x < len && depth < c.depth; x++) {
      while (stack.length && stack[stack.length - 1] <= S[x]) stack.pop();
      if (stack.length > depth) depth = stack.length;
      if (T[x] === OBJ || T[x] === ARR) stack.push(E[x]);
    }
  }
  const nodes = c.nodes - oldCounted + sub.nodes;
  const out = { text, len, type: T, start: S, end: E, first: F, next: N, count: K, keyStart: KS, lineStarts: L, nodes, depth, dups };
  if (objKeys) Object.defineProperty(out, 'objKeys', { value: objKeys, writable: true }); // (not a field the tree compares by)
  if (wide) Object.defineProperty(out, 'wide', { value: wide.map(([a, b]) => (a > to ? [a + delta, b + delta] : [a, b])) }); // (nor this: none is in what was read again)
  if ((nodeShift && nodeShift.y0 < len) || lineShift) out.shift = { y0: nodeShift && nodeShift.y0 < len ? nodeShift.y0 : len, d: nodeShift ? nodeShift.d : 0, j0: lineShift ? lineShift.j0 : L.length, ld: lineShift ? lineShift.ld : 0 };
  if (errs) {
    if (errs.some(([e]) => e.severity === 'error')) {
      out.dups = []; out.vals = vals; out.keys = keys;
      out.errors = errs.map(([e]) => ({ message: e.message, ...lineCol(out, e.offset), offset: e.offset, severity: e.severity }));
      out.errMeta = errs.map(([, m]) => m);
      out.ok = false;
    } else {
      // no error left: the strict tree (its warnings are duplicate keys only,
      // and with no error there is no error node or recovered value)
      out.dups = errs.map(([e, m]) => [e.offset, m.key, m.member]);
    }
  }
  return out;
}

// A document WITH syntax errors as the compact tree: parse()'s recovery,
// step for step (json-parse.js), written to the typed arrays. Its view equals
// parse()'s tree, its errors parse()'s errors (same order), its stats parse()'s
// stats. Extra over parseCompact: type ERR (a value that could not be read;
// its raw text is its range), vals (id -> a string value that is not its
// literal: a bad escape, a raw control char, single quotes, no closing quote)
// and keys (member id -> a key that is not its literal: bare keys, which may
// be null), errors and ok. Line/col come from lineStarts, which here holds
// EVERY line break (recovery skips over text that is not whitespace).
// Returns null for an empty document (parse() has no root there).
//
// range { from, to, depth }: the recovery of only the container at `from`,
// at that depth (as a whole-text parse reaches it: inside a container nothing
// depends on the containers around it until it closes); null unless it closes
// with its own bracket exactly at `to`. Its errors then carry no line/col
// (the caller places them) and its line starts list the breaks inside it.
export const ERR = 8;
export const LOOSE_ERR_CAP = 100000;
export function parseLoose(text, range = null) {
  const n = text.length;
  let cap = 1024 + ((range ? (range.run && range.run.stop >= 0 ? range.run.stop : range.to) - range.from : n) >> 3);
  let type = new Uint8Array(cap), start = new Uint32Array(cap), end = new Uint32Array(cap);
  let first = new Int32Array(cap), next = new Int32Array(cap), count = new Uint32Array(cap), keyStart = new Int32Array(cap);
  let len = 0, nodes = 0, maxDepth = 0, pos = range ? range.from : 0;
  const errors = [];
  const vals = new Map(), keys = new Map();
  // per error, where the parse was when it was raised (raising order = text
  // order, so an edit can tell the errors raised inside a container from
  // those before and after it) and, for a duplicate key, its member's id
  const errMeta = [];
  const grow = () => {
    cap *= 2;
    const g = (A, a) => { const b = new A(cap); b.set(a); return b; };
    type = g(Uint8Array, type); start = g(Uint32Array, start); end = g(Uint32Array, end);
    first = g(Int32Array, first); next = g(Int32Array, next); count = g(Uint32Array, count); keyStart = g(Int32Array, keyStart);
  };
  const alloc = (t, s) => {
    if (len === cap) grow();
    type[len] = t; start[len] = s; end[len] = s; first[len] = -1; next[len] = -1; count[len] = 0; keyStart[len] = -1;
    return len++;
  };
  // (past LOOSE_ERR_CAP an error is counted, not kept: 16 MB of "a," made
  // 24 M of them, a 7.5 GB heap; a tree with uncounted ones re-parses whole
  // on an edit -- editCompact merges the list)
  let cut = 0, cutError = false;
  // (a container ended by another's closer or by what follows its comma, a string by a guess: read by its range alone, it may end elsewhere)
  let frail = false; const wides = []; // (wides: [a "#" text's start, the end of what was looked at for it])
  const error = (message, at = pos) => {
    if (errors.length >= LOOSE_ERR_CAP) { cut++; cutError = true; return; }
    errors.push({ message, offset: at, severity: 'error' }); errMeta.push({ emit: pos, member: -1 });
  };
  const warn = (message, at = pos, member = -1, key) => {
    if (errors.length >= LOOSE_ERR_CAP) { cut++; return; }
    errors.push({ message, offset: at, severity: 'warning' });
    errMeta.push(key === undefined ? { emit: pos, member } : { emit: pos, member, key });
  };
  // (a comment named and passed over, as space: "// note" before a key was
  // "object key must be a double-quoted string", and its text a key)
  // (raised at its start, before it is passed over: raised at its end, where the next key may begin -- {/* c */"a": 1} --, an
  // edit of either listed it twice or lost it)
  const comment = () => {
    const at = pos;
    if (text.charCodeAt(pos) === 35 || text.charCodeAt(pos + 1) === 47) { const e = text.indexOf('\n', pos); error(COMMENT_MSG, at); pos = e < 0 ? text.length : e; return; }
    const e = text.indexOf('*/', pos + 2);
    error(e < 0 ? 'unterminated comment: missing */ (and JSON has no comments)' : COMMENT_MSG, at); pos = e < 0 ? text.length : e + 2;
  };
  const ws = () => { for (;;) { const c = text.charCodeAt(pos); if (c === 32 || c === 9 || c === 10 || c === 13) pos++; else if (c === 35 && hashText(text, pos) < 0 || c === 47 && (text.charCodeAt(pos + 1) === 47 || text.charCodeAt(pos + 1) === 42)) comment(); else if (c >= 0xa0 && oddEnd(text, pos) > pos) { const e = oddEnd(text, pos); error(oddMsg(text, pos, e)); pos = e; } else return; } };
  const isDigit = (c) => c >= 48 && c <= 57;
  const digits = () => { while (isDigit(text.charCodeAt(pos))) pos++; };
  // (its place in a container counts to the depth, as a value's there does: {"a"} read whole was depth 0, an edit's 1)
  const errorNode = (s = pos) => { const id = alloc(ERR, s); end[id] = pos; return id; };
  function skipStringRaw() {
    pos++;
    while (pos < n) {
      const ch = text.charCodeAt(pos++);
      if (ch === 92) { if (pos < n) pos++; continue; }
      if (ch === 34 || ch === 10) return;
    }
  }
  function resync(close) {
    let depth = 0;
    while (pos < n) {
      const ch = text.charCodeAt(pos);
      if (depth === 0 && (ch === 44 || ch === close)) return;
      if (ch === 123 || ch === 91) depth++;
      else if (ch === 125 || ch === 93) { if (depth === 0) return; depth--; }
      else if (ch === 34) { skipStringRaw(); continue; }
      pos++;
    }
  }
  const HEXC = (h) => (h >= 48 && h <= 57) || (h >= 65 && h <= 70) || (h >= 97 && h <= 102);
  // a string at pos ('"'): its value, and whether its literal IS that value
  // (no error on the way, so the source slice decodes to it)
  let strClean = true;
  function string(s, asKey = false) {
    // fast path: no escape, no control char, a closing quote
    let q = pos + 1;
    for (;;) { const c = text.charCodeAt(q); if (c === 34 || c === 92 || !(c >= 0x20)) break; q++; }
    if (text.charCodeAt(q) === 34) { const v = text.slice(pos + 1, q); pos = q + 1; strClean = true; return v; }
    pos++;
    let out = '';
    let clean = true;
    for (;;) {
      if (pos >= n) { error('unterminated string', s); clean = false; break; }
      const ch = text.charCodeAt(pos);
      if (ch === 34) { pos++; break; }
      if (ch === 10) { const nl = pos, k = slipEnd(text, s, pos, asKey); if (k >= 0) { pos = k; out = text.slice(s + 1, k); frail = true; } error(NEWLINE_MSG, nl); clean = false; break; } // (at the newline: at the quote, the caret went to the string's start)
      if (ch === 92) {
        pos++;
        if (pos >= n) { error('unterminated escape sequence', s); clean = false; break; }
        const escAt = pos; // (its letter's place: said one past it, the caret went to the next)
        const esc = text[pos++];
        switch (esc) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'u': {
            let hex = '';
            for (let i = 0; i < 4 && pos < n && HEXC(text.charCodeAt(pos)); i++) hex += text[pos++];
            if (hex.length !== 4) { error('invalid \\u escape: expected 4 hex digits'); out += '�'; clean = false; }
            else out += String.fromCharCode(parseInt(hex, 16));
            break;
          }
          default: error(`invalid escape sequence "\\${esc}"`, escAt); out += esc; clean = false;
        }
        continue;
      }
      if (ch < 0x20) { error(`raw control character (0x${ch.toString(16)}) in string: it must be escaped`); out += text[pos++]; clean = false; continue; } // (kept, as parse() keeps it: shown as <U+0001>, not as a bad byte's �)
      out += text[pos++];
    }
    strClean = clean;
    return out;
  }
  // (a value and all in it, the open containers in a list of our own: called from one another, objects ran out of the
  // worker's stack at some 1,000 levels, the limit here -- "could not read the file" for a deeper one)
  function value(depth, close = 0) {
    const up = [];
    let f = null;
    for (;;) {
      let v = leaf(depth, close);
      if (v < 0) {
        const s = pos, obj = text.charCodeAt(pos) === 123, id = alloc(obj ? OBJ : ARR, s);
        pos++; ws();
        if (text.charCodeAt(pos) === (obj ? 125 : 93)) { pos++; end[id] = pos; nodes++; v = id; }
        else { if (f) up.push(f); f = { id, s, obj, par: f, comma: -1, errs: 0, depth: depth + 1, close: obj ? 125 : 93, last: -1, cnt: 0, seen: null, only: null, ks: -1, key: null, keyClean: true }; }
      }
      for (;;) {
        if (v >= 0 && !f) return v;
        if (v < 0 || (f.obj ? tookMember(f, v) : tookItem(f, v))) {
          v = f.obj ? nextKey(f) : nextItem(f);
          if (v === READ) { depth = f.depth; close = f.close; break; }
          if (v >= 0) continue; // (a key with no value: its error node)
        }
        count[f.id] = f.cnt; end[f.id] = pos; nodes++;
        v = f.id; f = up.pop() || null;
      }
    }
  }
  // a value that is no container, or -1 with pos at the bracket of one
  function leaf(depth, close) {
    if (depth > MAX_DEPTH) {
      error(`nesting deeper than ${MAX_DEPTH} levels`);
      resync(125);
      // (at a bracket that closes no container open here: stepped past -- left, its list asked for a value there again, for
      // ever, and the worker with it: 1,001 "[" then "}")
      const ch = text.charCodeAt(pos); if (pos < n && ch !== 44 && ch !== close) pos++;
      return errorNode();
    }
    if (depth > maxDepth) maxDepth = depth;
    ws();
    while (close && text.charCodeAt(pos) === 58) { error(COLON_MSG); frail = true; pos++; ws(); } // (frail: [:] with a space typed in it lost its second problem)
    if (pos >= n) { error('unexpected end of input: a value was expected'); return errorNode(); }
    const s = pos;
    const c = text.charCodeAt(pos);
    if (c === 123 || c === 91) return -1;
    if (c === 34) {
      const v = string(s);
      const id = alloc(STR, s); end[id] = pos; nodes++;
      if (!strClean) vals.set(id, v);
      return id;
    }
    const slip = close ? slipValue(text, pos) : null;
    if (slip) { error(slip.message); if (slip.look && !range && wides.length < 1000) wides.push([s, slip.look]); else if (slip.wide) frail = true; pos = slip.end; return errorNode(s); }
    if (c === 45 || isDigit(c)) return number(s);
    if (text.startsWith('true', pos)) return word(4, TRUE, s);
    if (text.startsWith('false', pos)) return word(5, FALSE, s);
    if (text.startsWith('null', pos)) return word(4, NUL, s);
    if (text.startsWith('NaN', pos)) { error('NaN is not valid JSON'); pos += 3; return errorNode(s); }
    if (text.startsWith('Infinity', pos)) { error('Infinity is not valid JSON'); pos += 8; return errorNode(s); }
    if (c === 39) {
      error('single-quoted string: JSON requires double quotes');
      pos++;
      let out = '';
      // (\' and \\ read as the character: 'don\'t' ended at its \', and Copy value gave 'don\' -- as json-parse.js)
      { const e = quotedValueEnd(text, pos); out = unquoteValue(text.slice(pos, e)); pos = e; if (sqLook) { if (!range && wides.length < 1000) wides.push([s, sqLook]); else frail = true; } }
      if (text.charCodeAt(pos) === 39) pos++;
      const id = alloc(STR, s); end[id] = pos; nodes++;
      vals.set(id, out);
      return id;
    }
    const whole = String.fromCodePoint(text.codePointAt(pos)); // (the whole character, as json-parse.js)
    error(`unexpected character ${UNSEEN.test(whole) ? showUnseen(whole) : JSON.stringify(whole)}: a value was expected`);
    // (a missing value -- {"a": , "b": 1}, [1,,3] -- leaves the , } ] to its
    // container: taken as the value's, the member after it was lost, "b"
    // not in the tree or a search, a second error said)
    // (its own container's closer only: [} taken so, nothing ever took the })
    if (close && (c === 44 || c === close)) return errorNode(s);
    pos += whole.length;
    return errorNode(s);
  }
  function word(w, t, s) { const id = alloc(t, s); pos += w; end[id] = pos; nodes++; return id; }
  function number(s) {
    if (text.charCodeAt(pos) === 45) pos++;
    // (named, as json-parse.js has them: -Infinity, -NaN, 0x1F)
    for (const w of ['Infinity', 'NaN']) if (text.startsWith(w, pos)) { error(`-${w} is not valid JSON`, s); pos += w.length; return errorNode(s); }
    if (pos >= n) { error('unterminated number', s); return errorNode(s); }
    if (text.charCodeAt(pos) === 48 && (text.charCodeAt(pos + 1) | 32) === 120 && /[0-9a-fA-F]/.test(text[pos + 2] || '')) {
      error('hexadecimal numbers are not valid JSON (write it in decimal)', s);
      pos += 2; for (let c; pos < n && ((c = text.charCodeAt(pos)) >= 48 && c <= 57 || (c | 32) >= 97 && (c | 32) <= 102); pos++);
      return errorNode(s);
    }
    const c = text.charCodeAt(pos);
    if (c === 48) {
      pos++;
      if (pos < n && isDigit(text.charCodeAt(pos))) { error('leading zeros are not allowed in JSON numbers'); digits(); }
    } else if (c >= 49 && c <= 57) digits();
    else { error('invalid number: a digit was expected'); return errorNode(s); }
    if (text.charCodeAt(pos) === 46) {
      pos++;
      if (pos >= n || !isDigit(text.charCodeAt(pos))) error('invalid number: a digit was expected after the decimal point');
      else digits();
    }
    const e = text.charCodeAt(pos);
    if (e === 101 || e === 69) {
      pos++;
      const sg = text.charCodeAt(pos);
      if (sg === 43 || sg === 45) pos++;
      if (pos >= n || !isDigit(text.charCodeAt(pos))) error('invalid number: a digit was expected in the exponent');
      else digits();
    }
    const id = alloc(NUM, s); end[id] = pos; nodes++;
    return id;
  }
  // an open container's next value: READ, at it; DONE, the container ended
  function nextKey(f) {
    ws();
    while (text.charCodeAt(pos) === 44) { error(COMMA_MSG); f.comma = -1; pos++; ws(); } // (not by a call each: 100,000 of them were past the stack)
    if (pos >= n) { error('unterminated object: missing }', f.s); return DONE; }
    if (text.charCodeAt(pos) === 125) { pos++; return DONE; }
    if (text.charCodeAt(pos) === 93) return wrongCloser(f) ? nextKey(f) : DONE;
    if ((text.charCodeAt(pos) === 123 || text.charCodeAt(pos) === 91) && f.comma >= 0) { frail = true; if (f.par && !f.par.obj && f.errs === errors.length + cut) { pos = f.comma; error(OPEN_OBJECT); return DONE; } }
    const ks = pos;
    let key = null, keyClean = true;
    if (text.charCodeAt(pos) === 34) {
      key = string(ks, true); keyClean = strClean; nodes++;
    } else {
      const sq = text.charCodeAt(pos) === 39; // (named, as a single-quoted value is: a key error and an "unquoted key" warning both)
      let bare = '';
      { const e = sq ? quotedKeyEnd(text, pos) : 0; if (e) { bare = text.slice(pos, e); pos = e; } else if (sq && sqLook) { if (!range && wides.length < 1000) wides.push([ks, sqLook]); else frail = true; } }
      for (;;) { const ch = text.charCodeAt(pos); if (pos >= n || ch === 58 || ch === 44 || ch === 123 || ch === 125) break; bare += text[pos++]; }
      error(slipKey(bare), ks);
      key = bare.trim() || null;
      keyClean = false;
      if (sq && key !== null) key = unquoteKey(key);
    }
    ws();
    f.ks = ks; f.key = key; f.keyClean = keyClean;
    // (no ":" and no value -- {a,b}: the colon's error says it, as json-parse.js)
    if (text.charCodeAt(pos) === 58) { pos++; return READ; }
    if (text.charCodeAt(pos) === 61) { error(EQUALS_MSG); pos += text.charCodeAt(pos + 1) === 62 ? 2 : 1; return READ; }
    error('expected ":" after object key');
    const ch = text.charCodeAt(pos);
    if (ch !== 44 && ch !== 125) return READ;
    if (f.depth > maxDepth) maxDepth = f.depth;
    return errorNode();
  }
  function nextItem(f) {
    ws();
    if (pos >= n) { error('unterminated array: missing ]', f.s); return DONE; }
    if (text.charCodeAt(pos) === 93) { pos++; return DONE; }
    if (text.charCodeAt(pos) === 125) return wrongCloser(f) ? nextItem(f) : DONE;
    if (text.charCodeAt(pos) === 34 && f.comma >= 0 && keyAhead(text, pos)) { frail = true; if (f.par && f.par.obj && f.errs === errors.length + cut) { pos = f.comma; error(OPEN_ARRAY); return DONE; } }
    return READ;
  }
  // a value read, put in its container, and what follows it: true when another may come
  function link(f, v) { if (f.last < 0) first[f.id] = v; else next[f.last] = v; f.last = v; f.cnt++; }
  function tookMember(f, v) {
    const { key, ks } = f;
    keyStart[v] = ks;
    if (!f.keyClean) keys.set(v, key);
    if (key !== null) {
      if (f.only === null && !f.seen) f.only = key;
      else {
        if (!f.seen) { f.seen = new Set(); f.seen.add(f.only); }
        if (f.seen.has(key)) warn(`duplicate key "${key}"`, ks, v, key); else f.seen.add(key);
      }
    }
    link(f, v);
    return after(f);
  }
  function tookItem(f, v) {
    link(f, v);
    return after(f);
  }
  // the other kind's closer in f: true when f goes on (as json-parse.js)
  function wrongCloser(f) {
    frail = true;
    const r = slipCloser(f.obj, text, pos, f.par ? f.par.obj : undefined, f.par && f.par.par ? f.par.par.obj : undefined);
    error(r.message);
    if (r.how !== 'missing') pos++;
    return r.how === 'extra' ? after(f) : false;
  }
  function after(f) {
    ws();
    const ch = text.charCodeAt(pos);
    if (ch === 44) { f.comma = pos; f.errs = errors.length + cut; pos++; ws(); if (text.charCodeAt(pos) === f.close) { error(f.obj ? 'trailing comma in object' : 'trailing comma in array', f.comma); pos++; return false; } return true; }
    if (ch === f.close) { pos++; return false; }
    if (pos >= n) { error(f.obj ? 'unterminated object: missing }' : 'unterminated array: missing ]', f.s); return false; }
    if (ch === 125 || ch === 93) return wrongCloser(f);
    error(slipAfter(f.obj, text, pos));
    resync(f.close);
    f.comma = -1;
    if (text.charCodeAt(pos) === 44) { pos++; return true; }
    return after(f);
  }

  try { const c = finish(); if (c && frail) { if (range) return null; c.frail = true; } else if (c && wides.length) Object.defineProperty(c, 'wide', { value: wides }); return c; } finally { reach = pos; }
  function finish() {
  const lines = [];
  if (range && range.run && range.run.obj) {
    // parseCompact's object run mode, with object()'s recovery: null unless
    // the members end at `stop` at the loop's top, or (stop -1) at the
    // object's own '}' ending exactly at `to`; null too for a key twice in
    // the run (its warning: the edit takes the whole object then). top.keys:
    // the run's keys (null: no key)
    const { stop, atOpen, afterComma, comma } = range.run;
    let tf = -1, last = -1, cnt = 0, closed = false;
    const runKeys = [], inRun = new Set();
    if (atOpen) { ws(); if (text.charCodeAt(pos) === 125) { pos++; closed = true; } }
    else if (afterComma) { ws(); if (text.charCodeAt(pos) === 125) { error('trailing comma in object', comma); pos++; closed = true; } }
    while (!closed) {
      ws();
      if (stop >= 0) { if (pos === stop) break; if (pos > stop) return null; }
      if (pos >= n) return null; // unterminated
      if (text.charCodeAt(pos) === 125) { pos++; closed = true; break; }
      const ks = pos;
      let key = null, keyClean = true;
      if (text.charCodeAt(pos) !== 34) return null; // (a key that is none, a second comma: the edit takes the whole object, nextKey's words)
      key = string(ks, true); keyClean = strClean; nodes++;
      ws();
      // (no ":" and no value -- {a,b}: the colon's error says it, as json-parse.js)
      let v;
      if (text.charCodeAt(pos) === 58) { pos++; v = value(range.depth, 125); }
      else if (text.charCodeAt(pos) === 61) return null;
      else { error('expected ":" after object key'); const ch = text.charCodeAt(pos); if (ch === 44 || ch === 125) { if (range.depth > maxDepth) maxDepth = range.depth; v = errorNode(); } else v = value(range.depth, 125); }
      keyStart[v] = ks;
      if (!keyClean) keys.set(v, key);
      if (key !== null) { if (inRun.has(key)) return null; inRun.add(key); }
      runKeys.push(key);
      if (last < 0) tf = v; else next[last] = v;
      last = v; cnt++;
      ws();
      const ch = text.charCodeAt(pos);
      if (ch === 44) { const cm = pos++; ws(); if (text.charCodeAt(pos) === 125) { error('trailing comma in object', cm); pos++; closed = true; break; } continue; }
      if (ch === 125) { pos++; closed = true; break; }
      if (pos >= n) return null;
      if (ch === 93) return null;
      error(slipAfter(true, text, pos));
      resync(125);
      if (text.charCodeAt(pos) === 44) { pos++; continue; }
      if (text.charCodeAt(pos) === 125) { pos++; closed = true; break; }
      return null; // (pos >= n) unterminated
    }
    if (closed ? stop >= 0 || pos !== range.to : false) return null;
    if (cut) return null; // (errors left out: the merge needs them all)
    for (let p = text.indexOf('\n', range.from); p >= 0 && p < pos; p = text.indexOf('\n', p + 1)) lines.push(p + 1);
    return {
      text, len,
      type: type.slice(0, len), start: start.slice(0, len), end: end.slice(0, len),
      first: first.slice(0, len), next: next.slice(0, len), count: count.slice(0, len), keyStart: keyStart.slice(0, len),
      lineStarts: Uint32Array.from(lines), nodes, depth: maxDepth, vals, keys, errMeta, errors,
      top: { first: tf, last, count: cnt, end: pos, keys: runKeys },
    };
  }
  if (range && range.run) {
    // parseCompact's run mode, with array()'s recovery: null unless the
    // elements end at `stop` at the loop's top, or (stop -1) at the array's
    // own ']' ending exactly at `to`
    const { stop, atOpen, afterComma, comma } = range.run;
    let tf = -1, last = -1, cnt = 0, closed = false;
    if (atOpen) { ws(); if (text.charCodeAt(pos) === 93) { pos++; closed = true; } }
    else if (afterComma) { ws(); if (text.charCodeAt(pos) === 93) { error('trailing comma in array', comma); pos++; closed = true; } }
    while (!closed) {
      ws();
      if (stop >= 0) { if (pos === stop) break; if (pos > stop) return null; }
      if (pos >= n) return null; // unterminated
      if (text.charCodeAt(pos) === 93) { pos++; closed = true; break; }
      const c0 = text.charCodeAt(pos);
      if (c0 === 125 || c0 === 34 && keyAhead(text, pos)) return null; // (what closes this array is for the container around it to say)
      const v = value(range.depth, 93);
      if (last < 0) tf = v; else next[last] = v;
      last = v; cnt++;
      ws();
      const ch = text.charCodeAt(pos);
      if (ch === 44) { const cm = pos++; ws(); if (text.charCodeAt(pos) === 93) { error('trailing comma in array', cm); pos++; closed = true; break; } continue; }
      if (ch === 93) { pos++; closed = true; break; }
      if (pos >= n) return null;
      if (ch === 125) return null;
      error(slipAfter(false, text, pos));
      resync(93);
      if (text.charCodeAt(pos) === 44) { pos++; continue; }
      if (text.charCodeAt(pos) === 93) { pos++; closed = true; break; }
      return null; // (pos >= n) unterminated
    }
    if (closed ? stop >= 0 || pos !== range.to : false) return null;
    if (cut) return null; // (errors left out: the merge needs them all)
    for (let p = text.indexOf('\n', range.from); p >= 0 && p < pos; p = text.indexOf('\n', p + 1)) lines.push(p + 1);
    return {
      text, len,
      type: type.slice(0, len), start: start.slice(0, len), end: end.slice(0, len),
      first: first.slice(0, len), next: next.slice(0, len), count: count.slice(0, len), keyStart: keyStart.slice(0, len),
      lineStarts: Uint32Array.from(lines), nodes, depth: maxDepth, vals, keys, errMeta, errors,
      top: { first: tf, last, count: cnt, end: pos },
    };
  }
  if (range) {
    value(range.depth);
    // closed by its own bracket at `to` (the text ending inside it raises
    // "unterminated" with its start as the offset)
    if (cut || pos !== range.to || errors.some((e) => e.offset === range.from && /^unterminated (object|array):/.test(e.message))) return null;
    for (let p = text.indexOf('\n', range.from); p >= 0 && p < range.to; p = text.indexOf('\n', p + 1)) lines.push(p + 1);
    return {
      text, len,
      type: type.slice(0, len), start: start.slice(0, len), end: end.slice(0, len),
      first: first.slice(0, len), next: next.slice(0, len), count: count.slice(0, len), keyStart: keyStart.slice(0, len),
      lineStarts: Uint32Array.from(lines), nodes, depth: maxDepth, vals, keys, errMeta, errors,
    };
  }
  ws();
  if (pos >= n) return null;
  value(0);
  ws();
  if (pos < n) { error('unexpected trailing content after the top-level value'); pos = n; }
  lines.push(0);
  for (let p = text.indexOf('\n'); p >= 0; p = text.indexOf('\n', p + 1)) lines.push(p + 1);
  const c = {
    text, len,
    type: type.slice(0, len), start: start.slice(0, len), end: end.slice(0, len),
    first: first.slice(0, len), next: next.slice(0, len), count: count.slice(0, len), keyStart: keyStart.slice(0, len),
    lineStarts: Uint32Array.from(lines), nodes, depth: maxDepth, dups: [], vals, keys, errMeta,
  };
  c.errors = errors.map((e) => ({ message: e.message, ...lineCol(c, e.offset), offset: e.offset, severity: e.severity }));
  c.ok = !cutError && !errors.some((e) => e.severity === 'error');
  if (cut) c.errorsCut = cut; // (errors raised past LOOSE_ERR_CAP, not kept)
  return c;
  }
}

// 1-based line/col of an offset (col counts UTF-16 units, as parse() does)
export function lineCol(c, offset) {
  const ls = c.lineStarts, h = c.shift, j0 = h ? h.j0 : Infinity, ld = h ? h.ld : 0;
  const at = (j) => (j >= j0 ? ls[j] + ld : ls[j]); // (a held shift: settle)
  let lo = 0;
  let hi = ls.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (at(mid) <= offset) lo = mid; else hi = mid - 1; }
  return { line: lo + 1, col: offset - at(lo) + 1 };
}

// An edit's offset shift, held: { y0, d, j0, ld } -- ids from y0 on read d
// more (start, end, a key's start), line starts from j0 on ld more. editCompact
// holds it rather than move every offset after the edit (~20 ms a keystroke
// near the start of a 60 MB document); point reads add it (startC, endC,
// keyStartC, lineCol), whole-tree readers settle first, and the worker
// settles in its idle time, a slice at a time (settle(c, budget)): a slice
// moves y0 / j0 up, so what is still held is exact.
function applyNodes(S, E, KS, from, to, d) {
  for (let y = from; y < to; y++) { S[y] += d; E[y] += d; const k = KS[y]; if (k >= 0) KS[y] = k + d; }
}
export function settle(c, budget = Infinity) {
  const h = c && c.shift;
  if (!h) return true;
  const L = c.lineStarts;
  if (h.y0 < c.len) { const to = Math.min(c.len, h.y0 + budget); applyNodes(c.start, c.end, c.keyStart, h.y0, to, h.d); budget -= to - h.y0; h.y0 = to; }
  if (budget > 0 && h.j0 < L.length) { const to = Math.min(L.length, h.j0 + budget); for (let j = h.j0; j < to; j++) L[j] += h.ld; h.j0 = to; }
  if (h.y0 >= c.len && h.j0 >= L.length) { delete c.shift; return true; } // (a settled tree is as a parse makes it)
  return false;
}
export const startC = (c, id) => { const h = c.shift; return h && id >= h.y0 ? c.start[id] + h.d : c.start[id]; };
export const endC = (c, id) => { const h = c.shift; return h && id >= h.y0 ? c.end[id] + h.d : c.end[id]; };
export const keyStartC = (c, id) => { const h = c.shift, k = c.keyStart[id]; return h && id >= h.y0 && k >= 0 ? k + h.d : k; };
