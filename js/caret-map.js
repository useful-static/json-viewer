// Where a caret goes when a text is written again with other white space -- a
// Format, a Minify -- found from the two texts alone, so the change and the
// caret go into the editor as one step. (The editor's own mapping put a caret
// inside the replaced span at its edge, and the node selected again after a
// round trip to the worker moved it later: the keys typed between went to the
// start of the document.)
const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9;

// what is at p, code * 8 + length: a JSON escape is the character it stands for -- Format writes "\/" as "/", "\u00e9" as "é",
// and one of them before the caret sent it back to the start of the document
const ESC = { 34: 34, 92: 92, 47: 47, 98: 8, 102: 12, 110: 10, 114: 13, 116: 9 };
function unitAt(s, p) {
  const c = s.charCodeAt(p); if (c !== 92) return c * 8 + 1;
  const e = s.charCodeAt(p + 1); if (ESC[e] !== undefined) return ESC[e] * 8 + 2;
  const h = e === 117 ? s.slice(p + 2, p + 6) : ''; return /^[0-9a-fA-F]{4}$/.test(h) ? parseInt(h, 16) * 8 + 6 : c * 8 + 1;
}

// The nearest place past (k, i) where a few characters more in one of the two makes the next 12 (or all old has) the
// same, white space apart; null: none within 64
function meet(old, k, next, i) {
  const agree = (p, q) => {
    if (p >= old.length || q >= next.length || ws(old.charCodeAt(p)) || ws(next.charCodeAt(q))) return false;
    for (let n = 0; n < 12; n++) {
      while (p < old.length && ws(old.charCodeAt(p))) p++;
      while (q < next.length && ws(next.charCodeAt(q))) q++;
      if (p >= old.length) return n > 0;
      if (q >= next.length || old.charCodeAt(p++) !== next.charCodeAt(q++)) return false;
    }
    return true;
  };
  for (let d = 1; d <= 64; d++) { if (agree(k + d, i)) return [k + d, i]; if (agree(k, i + d)) return [k, i + d]; }
  return null;
}

// old, next: the span replaced and its replacement; at: the caret in old;
// prev: the character before the span. The place in next, or null when more
// than the white space differs before it.
export function mapCaret(old, next, at, prev = '') {
  let i = 0, run = 0; // (run: the white space just before the caret)
  for (let k = 0; k < at;) {
    if (ws(old.charCodeAt(k))) { k++; run++; continue; }
    const u = unitAt(old, k), len = u & 7;
    if (u >> 3 === 32) { k += len; run++; continue; } // ("\u0020", written as a space)
    run = 0;
    const was = i; // (in what was dropped -- the "+" of a "|+" --: right after what is before it, not past the line)
    while (i < next.length && ws(next.charCodeAt(i))) i++;
    if (i >= next.length) return null;
    const v = unitAt(next, i);
    // (a YAML Format may write "|+" or "|2" as "|", or an anchor after its comment: on from where the two agree again --
    // every caret below one was put by its line's number, which is another line there)
    if (v >> 3 !== u >> 3) { const r = meet(old, k, next, i); if (!r) return null; if (r[0] > at) return was; [k, i] = r; continue; }
    if (k + len > at) return i + Math.min(at - k, v & 7); // (inside the escape)
    k += len; i += v & 7;
  }
  const before = at > 0 ? old[at - 1] : prev, after = old.charCodeAt(at);
  // (before a token, not in or after one: before the same token)
  if (at < old.length && !ws(after) && before !== '' && (ws(before.charCodeAt(0)) || ',:[{'.includes(before))) {
    while (i < next.length && ws(next.charCodeAt(i))) i++;
  } else {
    // (after white space, a string's too: "two  words" -- past as much of it, where it is there)
    for (; run > 0 && i < next.length && ws(next.charCodeAt(i)); run--) i++;
  }
  return i;
}

// how many characters before a place belong to an escape it is inside of (tail: the text before it, head: from it on); 0: none
export function insideEscape(tail, head) {
  for (let p = tail.length - 1; p >= 0 && p > tail.length - 6; p--) {
    if (tail.charCodeAt(p) !== 92) continue;
    let q = p; while (q > 0 && tail.charCodeAt(q - 1) === 92) q--;
    if ((p - q) % 2) continue; // (the second of a pair)
    return p + (unitAt(tail.slice(p) + head.slice(0, 6), 0) & 7) > tail.length ? tail.length - p : 0;
  }
  return 0;
}

const isQ = (c) => c === 34 || c === 39 || c === 96 || c === 0xb4 || (c >= 0x2018 && c <= 0x201f);
const isWord = (c) => c === 95 || c === 36 || c === 43 || c === 45 || c === 46 || (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c > 127 && !isQ(c));
const lower = (c) => (c >= 65 && c <= 90 ? c + 32 : c);
const same = (a, b) => a === b || (isQ(a) && isQ(b));
const FAR = 64, RUN = 4; // (how far on the two are looked for the same again, and by how many characters)

// The same through a Repair, which changes more: quotes and commas put in or
// taken out, comments dropped, True to true, None to null. The two are walked
// together, and past each such change to where they agree again; a caret in
// what was taken out goes where it was. null when they do not meet again.
export function mapRepaired(old, next, at) {
  let k = 0, n = 0, budget = 4e6;
  const O = (i) => old.charCodeAt(i), N = (i) => next.charCodeAt(i);
  while (k < at) {
    const a = O(k), b = N(n);
    if (a === b || (isQ(a) && isQ(b)) || (lower(a) === lower(b) && k < old.length && n < next.length)) { k++; n++; continue; }
    // a quote put in (before the comments: #fff, given quotes, is a value)
    if (isQ(b) && same(N(n + 1), a)) { n++; continue; }
    // a comment, not kept
    if (a === 47 && O(k + 1) === 42) { const e = old.indexOf('*/', k + 2); k = e < 0 ? old.length : e + 2; continue; }
    if ((a === 47 && O(k + 1) === 47) || a === 35) { const e = old.indexOf('\n', k); k = e < 0 ? old.length : e; continue; }
    // one character put in, or taken out; a control character written as its escape
    if (b === 92 && a < 32) { k++; n += N(n + 1) === 117 ? 6 : 2; continue; }
    if ((b === 44 || b === 58 || b === 91 || b === 92 || b === 48) && same(N(n + 1), a)) { n++; continue; }
    if ((isQ(a) || a === 44 || a === 92 || a === 43) && same(O(k + 1), b)) { k++; continue; }
    // white space put in, a bracket after it: [1][2] as [\n[1],\n[2]\n]
    if (ws(b) && !ws(a)) { let q = n; while (ws(N(q))) q++; if (same(N(q), a) || (N(q) === 91 && same(N(q + 1), a))) { n = q; continue; } }
    // a call around a value, taken off: callback(…), ObjectId(…)
    if (isWord(a) && !(k > 0 && isWord(O(k - 1)))) { let e = k; while (isWord(O(e))) e++; if (O(e) === 40) { k = e + 1; continue; } }
    if (a === 41) { k++; continue; }
    // one word for another (None, undefined: null): the caret as far into it
    if (isWord(a) && isWord(b) && (k > 0 && isWord(O(k - 1))) === (n > 0 && isWord(N(n - 1)))) {
      while (k < at && isWord(O(k))) { k++; if (isWord(N(n))) n++; }
      if (k < at) while (isWord(N(n))) n++;
      continue;
    }
    let hit = false;
    for (let d = 1; d <= FAR && !hit; d++) for (let i = d; i >= 0; i--) {
      if (--budget < 0) return null;
      const p = k + i, q = n + d - i; if (p > old.length || q > next.length) continue;
      let r = 0; while (r < RUN && p + r < old.length && q + r < next.length && same(O(p + r), N(q + r))) r++;
      if (r === RUN || (r > 0 && p + r === old.length && q + r === next.length)) { k = p; n = q; hit = true; break; }
    }
    if (!hit) { if (n >= next.length || old.slice(k, at).trim() === '') break; return null; }
  }
  if (at > 0 && O(at - 1) === 92 && O(at) !== 92 && N(n - 1) === 92 && N(n) === 92) n++; // (a backslash doubled: not between the two)
  return Math.min(n, next.length);
}

// a selection's two ends through it: a word given quotes, all of it selected, is selected with them. And its start is not
// where text was put in before it: [1][2] became [\n[1],\n[2]\n], the 1 picked selected as "\n[1", and the next key took the
// bracket with it. A map or list picked whole starts where the bracket that its last one closes is
export function mapRepairedRange(old, next, from, to) {
  let a = mapRepaired(old, next, from); if (a === null || from === to) return a === null ? null : [a, a];
  let b = mapRepaired(old, next, to); if (b === null) return null;
  // (whole read either way: {c: #fff} has no comment, {"k": 1, /* [ */ …} has one -- a broken text does not say which)
  if (openerOf(old, from, to, true) === from || openerOf(old, from, to) === from) { const p = openerOf(next, a, b); if (p >= 0) a = p; }
  else if (!ws(N0(old, from)) && !isOpen(N0(old, from))) while (a < b && (ws(N0(next, a)) || isOpen(N0(next, a)))) a++;
  if (isQ(N0(next, a)) && !isQ(N0(old, from)) && isQ(N0(next, b)) && !isQ(N0(old, to))) b++;
  return [a, Math.max(a, b)];
}
const N0 = (s, i) => s.charCodeAt(i);
const isOpen = (c) => c === 91 || c === 123;
// where the bracket is that the one at to - 1 closes, from here on; -1: none. (Strings and comments passed over: a " anywhere, a '
// where a value may start -- "it's" in plain text opens none. A quote kind found to have no close from one place has none later:
// looked for at each, 63 KB of {\"escaped\": …} took 1.2 s, and four times that each doubling)
function openerOf(s, from, to, comments = false) {
  const last = N0(s, to - 1); if (last !== 93 && last !== 125) return -1;
  const open = [], none = {};
  for (let i = from; i < to; i++) {
    const c = N0(s, i), before = i === from ? 32 : N0(s, i - 1), fresh = ws(before) || isOpen(before) || before === 44 || before === 58 || before === 93 || before === 125 || before === 47;
    if (!none[c] && (c === 34 || (c === 39 && fresh))) { let q = i + 1; while (q < to && N0(s, q) !== c) q += N0(s, q) === 92 ? 2 : 1; if (q < to) i = q; else none[c] = true; }
    else if (comments && c === 47 && N0(s, i + 1) === 42 && !none['*']) { const e = s.indexOf('*/', i + 2); if (e < 0 || e >= to) none['*'] = true; else i = e + 1; }
    else if (comments && fresh && ((c === 47 && N0(s, i + 1) === 47) || c === 35) && !none['\n']) { const e = s.indexOf('\n', i); if (e < 0 || e >= to) none['\n'] = true; else i = e; }
    else if (isOpen(c)) open.push(i);
    else if (c === 93 || c === 125) { const p = open.pop(); if (i === to - 1) return p === undefined ? -1 : p; }
  }
  return -1;
}

// Where a value's range is after changes ([from, to, inserted], in order, by the text before them), and how sure that is:
// 0 none touched it, 1 one did (text put in beside it is its own up to a comma, a colon, a bracket or a space: "12" before
// 3 is 123 -- a guess, YAML's rules are others), 2 written over with what is round it (a caret where it was: its path may
// still name it), 3 deleted.
const PARTS = /[\s,:[\]{}]/;
export function placeAfter(changes, start, end) {
  let ds = 0, de = 0, how = 0;
  for (const [from, to, ins] of changes) {
    const d = ins.length - (to - from);
    if (to < start) { ds += d; de += d; continue; }
    if (from > end) break;
    if ((from < start && to >= end && to > start) || (from === start && to >= end && to > start && (to > end || !ins))) { const at = start + ds + Math.min(0, from - start); return [at, at, ins ? 2 : 3]; }
    // (put in just before it and parted from it, "5, " before 11: it is moved, no more)
    if (to === start) { let n = 0; while (n < ins.length && !PARTS.test(ins[ins.length - 1 - n])) n++; de += d; ds += d - n; if (n || from < to) how = 1; continue; }
    how = 1;
    if (from < start) { ds += from - start; de += d; }
    else if (to <= end && from < end) de += d;
    else if (from < end) de += from - end;
    else { let n = 0; while (n < ins.length && !PARTS.test(ins[n])) n++; de += n; break; }
  }
  return [start + ds, Math.max(start + ds, end + de), how];
}
// Whether [s, e) of text reaches past [a, b) only over what these edits put in, and white space: a list with a first item
// typed has grown; a list that took in the rest of the text -- a quote left open -- has not. (each edit's changes in the
// order read, their places in the text before it)
export function grownBy(edits, text, a, b, s, e) {
  let put = [];
  for (const c of edits) {
    const by = [0]; for (const [from, to, ins] of c) by.push(by[by.length - 1] + ins.length - (to - from));
    const map = (p, end) => { let lo = 0, hi = c.length; while (lo < hi) { const m = (lo + hi) >> 1; if (c[m][1] < p) lo = m + 1; else hi = m; } return lo < c.length && c[lo][0] < p ? c[lo][0] + by[lo] + (end ? c[lo][2].length : 0) : p + by[lo]; };
    put = put.map(([x, y]) => [map(x, false), map(y, true)]).concat(c.map(([from, , ins], i) => [from + by[i], from + by[i] + ins.length])).sort((x, y) => x[0] - y[0]);
  }
  const own = (x, y) => { for (const [f, g] of put) { if (g <= x) continue; if (f >= y) break; if (f > x && /\S/.test(text.slice(x, f))) return false; x = g; if (x >= y) return true; } return x >= y || !/\S/.test(text.slice(x, y)); };
  return own(s, Math.min(e, a)) && own(Math.max(s, b), e);
}
