// Where a caret goes when a text is written again with other white space -- a
// Format, a Minify -- found from the two texts alone, so the change and the
// caret go into the editor as one step. (The editor's own mapping put a caret
// inside the replaced span at its edge, and the node selected again after a
// round trip to the worker moved it later: the keys typed between went to the
// start of the document.)
const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9;

// old, next: the span replaced and its replacement; at: the caret in old;
// prev: the character before the span. The place in next, or null when more
// than the white space differs before it.
export function mapCaret(old, next, at, prev = '') {
  let i = 0;
  for (let k = 0; k < at; k++) {
    const c = old.charCodeAt(k);
    if (ws(c)) continue;
    while (i < next.length && ws(next.charCodeAt(i))) i++;
    if (next.charCodeAt(i) !== c) return null;
    i++;
  }
  const before = at > 0 ? old[at - 1] : prev, after = old.charCodeAt(at);
  // (before a token, not in or after one: before the same token)
  if (at < old.length && !ws(after) && before !== '' && (ws(before.charCodeAt(0)) || ',:[{'.includes(before))) {
    while (i < next.length && ws(next.charCodeAt(i))) i++;
  } else {
    // (after white space, a string's too: "two  words" -- past as much of it, where it is there)
    let run = 0; while (run < at && ws(old.charCodeAt(at - 1 - run))) run++;
    for (; run > 0 && i < next.length && ws(next.charCodeAt(i)); run--) i++;
  }
  return i;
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

// a selection's two ends through it: a word given quotes, all of it selected, is selected with them
export function mapRepairedRange(old, next, from, to) {
  const a = mapRepaired(old, next, from); if (a === null || from === to) return a === null ? null : [a, a];
  let b = mapRepaired(old, next, to); if (b === null) return null;
  if (isQ(N0(next, a)) && !isQ(N0(old, from)) && isQ(N0(next, b)) && !isQ(N0(old, to))) b++;
  return [a, Math.max(a, b)];
}
const N0 = (s, i) => s.charCodeAt(i);
