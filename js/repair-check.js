// A repaired text read beside the one it was made from, whichever reader made
// it: json.place says where a text may hold more than one value, or values may
// have been one text -- {'a': 'x', 5: 'y'} was {"a": "x', 5: 'y"}, unsaid. It
// refuses nothing: what was meant is not known, only that the source has a mark
// of its structure where the result has none, or the other way round.
// The result's strings, numbers and words are taken in order, each looked for in
// the source from where the one before it ended: a repair keeps their order.
// Then what stood around it there is read. Signs (each alone catches little):
//   inner   its own quote inside a quoted text, beside a , : = or another quote
//   tail    a text ending in , or : whose closing quote starts the next one
//   lines   a quoted text over a line end, a , : [ { before the break
//   empty   "" where the source has no two quotes: [red', 1] was ["red","",1]
//   split   two values with nothing between them, one without quotes: 5 items"
//   word    NULL, TRUE, nil … without quotes, now a text; 10n, 1_000 too
//   quote   another quote put for one inside a text: `it's` was "it"s"
//   opener  a [ or { of the source gone, or one more
//   lost    letters or digits between two values, in no comment, gone
//   made    a text the source has not
//   escape  a backslash dropped, its letter kept: \u0061 as u0061
// (Tried and left: letters and digits compared alone, structure looked for in
// the result's texts alone, keys with a quote or colon, a text longer than its
// neighbours, "key:" places counted -- each named 0.6 to 50% of right repairs.)
// One pass over both; what is read again is charged to a budget, and with it spent the check ends, with what it has found: linear.
const QUOTE = { 34: 34, 39: 39, 96: 96, 0xb4: 0xb4, 0x201c: 0x201d, 0x201d: 0x201d, 0x201e: 0x201c, 0x2018: 0x2019, 0x2019: 0x2019 };
const isQuote = (c) => c === 34 || c === 39 || c === 96 || c === 0xb4 || (c >= 0x2018 && c <= 0x201e);
const doubles = (c) => c === 34 || (c >= 0x201c && c <= 0x201e);
// (a quote that ends a text opened by q: its own, or for a curly one any of its kind)
const own = (q, c) => c === q || c === QUOTE[q] || (q > 0x2000 && c > 0x2000 && isQuote(c) && doubles(q) === doubles(c));
const isSpace = (c) => c === 32 || c === 10 || c === 13 || c === 9 || c === 160 || c === 0xfeff || c === 12288 || (c >= 8192 && c <= 8203) || c === 8239 || c === 8287;
const isWord = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || (c >= 0xaa && !isSpace(c) && !isQuote(c) && c !== 0xb7 && (c < 0x2000 || c > 0x206f));
const isPunct = (c) => c === 44 || c === 58 || c === 59 || c === 61 || c === 62 || c === 43 || c === 40 || c === 41 || c === 91 || c === 93 || c === 123 || c === 125;
const ESC = { 110: 10, 116: 9, 114: 13, 98: 8, 102: 12, 118: 11, 48: 0 };
const WORDS = /^(?:null|true|false|nil|none|undefined)$/i, NUMBER = /^[-+]?\d[\d_]*(?:\.[\d_]+)?n?$/, MORE = /\s{0,20}\d{1,12} more (?:item|character)s?/y;
const hex = (t, i, n) => { let v = 0; for (let k = i; k < i + n; k++) { const c = t.charCodeAt(k), d = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1; if (d < 0) return -1; v = v * 16 + d; } return v; };

// src: the text given to the readers; out: the JSON made of it
// -> { n, first: { kind, at, to } | null, kinds } (at, to: in out)
export function checkRepair(src, out) {
  const N = src.length, M = out.length, kinds = {}; let n = 0, first = null;
  const flag = (kind, at, to) => { kinds[kind] = (kinds[kind] || 0) + 1; if (!first || first.at !== at) n++; if (!first) first = { kind, at, to }; };
  // (what may be read again: a repair that fits its source nowhere is not searched for ever)
  let budget = 4 * N + 100000, unfit = 0, p = 0;
  // the text out[a, b) in src from j: its end there, or -1. mQuote: a quote put for another; mInner: its own quote beside a
  // mark of structure; mLine: a line end after one; mEsc: a backslash dropped
  let mQuote = false, mInner = false, mLine = false, mEsc = false;
  const beside = (j) => { // (the quote at j, inside its text)
    let k = j + 1; while (k < N && k < j + 40 && isSpace(src.charCodeAt(k))) k++;
    const c = src.charCodeAt(k);
    if (c === 44 || c === 58 || c === 59 || c === 61 || isQuote(c)) return true;
    // (x' price: 'y -- a key after it, or a word and a quote: a comma or a colon missing. Not HTML's a="x" b="y")
    if (k > j + 1 && (isWord(c) || c === 45)) { let e = k; while (e < N && e < k + 40 && (isWord(src.charCodeAt(e)) || src.charCodeAt(e) === 45)) e++; const s = e; while (e < N && e < s + 8 && src.charCodeAt(e) === 32) e++; const d = src.charCodeAt(e); if (d === 58 || (e > s && isQuote(d))) return true; }
    k = j - 1; while (k > j - 40 && k > 0 && isSpace(src.charCodeAt(k))) k--;
    const b = src.charCodeAt(k); return b === 44 || b === 58 || b === 91 || b === 123;
  };
  // (Click "Save" then "Close" -- a quote that opens a word and the one that closes it are the text's own, but for a colon after
  // them, or a mark of structure before: a text taken in begins with a closing one)
  let pair = false;
  const taken = (j) => {
    if (pair) { pair = false; let k = j + 1; while (k < N && k < j + 40 && isSpace(src.charCodeAt(k))) k++; const c = src.charCodeAt(k); return c === 58 || c === 61; }
    const b = src.charCodeAt(j - 1); if ((!isSpace(b) && b !== 40) || !isWord(src.charCodeAt(j + 1))) return beside(j);
    let k = j - 1; while (k > j - 40 && k > 0 && isSpace(src.charCodeAt(k))) k--;
    const x = src.charCodeAt(k); if (x === 44 || x === 58 || x === 91 || x === 123) return true;
    pair = true; return false;
  };
  const member = (j) => { // (after the line end at j a key and its colon, a quote or a bracket -- not "Dear Ann,⏎thank you")
    let k = j; while (k < N && k < j + 200 && isSpace(src.charCodeAt(k))) k++;
    const c = src.charCodeAt(k); if (isQuote(c) || c === 123 || c === 125 || c === 91 || c === 93) return true;
    let e = k; while (e < N && e < k + 40 && (isWord(src.charCodeAt(e)) || src.charCodeAt(e) === 45)) e++;
    const w = e, quoted = isQuote(src.charCodeAt(e)); if (quoted) e++; while (e < N && e < k + 48 && src.charCodeAt(e) === 32) e++;
    if (w === k || src.charCodeAt(e) !== 58) return false;
    if (quoted) return true; // (a bare word and a colon is prose as well, Flour: 200 g -- a key by the quote or bracket after it)
    e++; while (e < N && e < k + 60 && src.charCodeAt(e) === 32) e++; const v = src.charCodeAt(e); return isQuote(v) || v === 91 || v === 123;
  };
  const match = (a, b, j, q) => {
    mQuote = mInner = mLine = mEsc = pair = false; let i = a, mark = 0; const s0 = j; // (mark: the last character not a space)
    while (i < b) {
      let c = out.charCodeAt(i), w = 1; const d = src.charCodeAt(j);
      if (c === d && c !== 92) { if (q && !mInner && own(q, c) && i + 1 < b && taken(j)) mInner = true; if (c > 32) mark = c; i++; j++; continue; }
      if (j >= N) { budget -= j - s0 + i - a; return -1; } // (the source read, not the token's part alone: a run of backslashes was read to its end for every token)
      if (c === 92) { const e = out.charCodeAt(i + 1); if (e === 117) { c = hex(out, i + 2, 4); w = 6; } else { c = ESC[e] ?? e; w = 2; } }
      if (d === 92) {
        const e = src.charCodeAt(j + 1);
        if ((e === 10 || e === 13) && c !== e) { j += e === 13 && src.charCodeAt(j + 2) === 10 ? 3 : 2; continue; } // (a line continued)
        const v = e === 117 ? hex(src, j + 2, 4) : e === 120 ? hex(src, j + 2, 2) : ESC[e] ?? e;
        if (v === c) { i += w; j += e === 117 ? 6 : e === 120 ? 4 : 2; mark = 1; continue; }
        if (c === 92) { i += w; j++; mark = 1; continue; } // (kept as a character)
        if (c === e) { if ((e === 117 && v >= 0) || (e > 96 && src.charCodeAt(s0 + 1) === 58 && src.charCodeAt(s0 + 2) === 92)) mEsc = true; i += w; j += 2; mark = 1; continue; } // (dropped)
        j++; continue;
      }
      if (c === d) { // (a raw quote, tab or line end, escaped in the result)
        if (c === 10 || c === 13) { if (q && q !== 96 && !mLine && (mark === 44 || mark === 58 || mark === 91 || mark === 123) && member(j)) mLine = true; } else if (q && !mInner && own(q, c) && i + w < b && taken(j)) mInner = true;
        if (c > 32) mark = c; i += w; j++; continue;
      }
      if (c === 32 && isSpace(d)) { i += w; j++; continue; }
      if (isQuote(d)) {
        // ('a' + 'b', and one text in pieces, 'a '⏎'b')
        let k = j + 1; while (k < N && k < j + 200 && isSpace(src.charCodeAt(k))) k++;
        if (src.charCodeAt(k) === 43) { k++; while (k < N && k < j + 200 && isSpace(src.charCodeAt(k))) k++; }
        if (k > j + 1 && isQuote(src.charCodeAt(k))) { j = k + 1; continue; }
        if (c === 34) { mQuote = true; i += w; j++; continue; }
      }
      if (d === 13 || (d >= 0x200b && d <= 0x200d) || d === 0xfeff) { j++; continue; }
      budget -= j - s0 + i - a; return -1;
    }
    return j;
  };
  // the gap before a token: from p over white space, comments, marks and "..." to where the token out[a, b) may begin
  let gSep = false, gOpen = 0, gParen = 0;
  const gap = (a, b) => {
    const head = b > a ? out.charCodeAt(a) : 0;
    while (p < N) {
      const c = src.charCodeAt(p);
      if (isSpace(c)) { p++; continue; }
      // (a text without quotes may begin with such a mark itself: [Object], /ab/, #fff)
      if (c === head && b - a > 2 && budget > 0 && (c === 91 || c === 123 || c === 40 || c === 47 || c === 35 || c === 46 || c === 62 || c === 0x2026)) { const e = match(a, b, p, 0); if (e >= 0) { budget -= e - p; if (!isWord(src.charCodeAt(e))) return; } }
      if (c === 47 && src.charCodeAt(p + 1) === 47) { const e = src.indexOf('\n', p); p = e < 0 ? N : e; } else if (c === 47 && src.charCodeAt(p + 1) === 42) { const e = src.indexOf('*/', p + 2); p = e < 0 ? N : e + 2; } else if (c === 35) { const e = src.indexOf('\n', p); p = e < 0 ? N : e; } else if (c === 0x2026 || (c === 46 && src.charCodeAt(p + 1) === 46 && src.charCodeAt(p + 2) === 46)) { p += c === 46 ? 3 : 1; MORE.lastIndex = p; if (MORE.test(src)) p = MORE.lastIndex; } else if (isPunct(c)) {
        if (c === 91 || c === 123) { gOpen++; gSep = true; } else if (c === 40) gParen++; else if (c !== 43 && c !== 41) gSep = true;
        p++;
      } else return;
    }
  };
  // (ObjectId( , new Date( -- a call's name: past its bracket)
  const callAt = (i) => {
    let j = i; if (src.startsWith('new ', j)) j += 4;
    const s = j; while (j < N && j < s + 64 && (isWord(src.charCodeAt(j)) || src.charCodeAt(j) === 46)) j++;
    const e = j; while (j < N && j < e + 8 && isSpace(src.charCodeAt(j))) j++;
    return e > s && src.charCodeAt(j) === 40 ? j : -1;
  };
  // where the token out[a, b) is, when it is not at p: its first characters looked for ahead
  const find = (a, b) => {
    let e = a; while (e < b && e < a + 24 && out.charCodeAt(e) !== 92) e++;
    if (e === a || budget <= 0 || unfit > 64) return -1;
    const k = src.slice(p, p + 2000).indexOf(out.slice(a, e)); budget -= 2000; return k < 0 ? -1 : p + k;
  };
  const wordsIn = (a, b) => { for (let k = a; k < b; k++) { const c = src.charCodeAt(k); if (isWord(c) && c !== 36) return true; } return false; };

  let i = 0, opens = 0, prev = null, seen = 0, next = 0; // (prev: the token before, { bare, key, at }; opens: the [ and { of out since it)
  while (i < M && budget > 0) {
    const c = out.charCodeAt(i);
    if (c === 32 || c === 10 || c === 13 || c === 9 || c === 44 || c === 58 || c === 93 || c === 125) { i++; continue; }
    if (c === 91 || c === 123) { opens++; i++; continue; }
    // a token of out, its text [a, b)
    const at = i, text = c === 34; let a = i, b;
    if (text) { b = ++a; while (b < M) { const d = out.charCodeAt(b); if (d === 34) break; b += d === 92 ? 2 : 1; } i = b + 1; } else { b = i + 1; while (b < M) { const d = out.charCodeAt(b); if (d === 44 || d === 93 || d === 125 || isSpace(d)) break; b++; } i = b; }
    let key = false; if (text) { let k = i; while (k < M && isSpace(out.charCodeAt(k))) k++; key = out.charCodeAt(k) === 58; }
    // its place in src
    const from = p; gSep = false; gOpen = gParen = 0; gap(a, text ? b : a);
    // (where the two are the same text it is JSON as it was, no sign in it: passed at once, back to the last but one comma
    // before they part -- most of a text is so, and read token by token 10 MB took 0.36 s. Tried again past that place only)
    if (at >= next && src.charCodeAt(p) === c && (!seen || (prev && !prev.bare && !prev.open && gSep && opens === gOpen))) {
      const off = p - at; let x = at, s1 = at, s2 = at, str = false;
      while (x < M) { const d = out.charCodeAt(x); if (d !== src.charCodeAt(x + off)) break; x++; if (d === 34) str = !str; else if (str) { if (d === 92) { if (out.charCodeAt(x) !== src.charCodeAt(x + off)) break; x++; } } else if (d === 44) { s2 = s1; s1 = x; } }
      if (x >= M) break;
      next = x + 1; if (s2 > i) { i = s2; p = s2 + off; prev = null; opens = 0; seen = 1; continue; }
    }
    if (a === b) { // an empty text
      const d = src.charCodeAt(p), two = isQuote(d) && own(d, src.charCodeAt(p + 1));
      if (p + 1 < N && !two && (!isQuote(d) || wordsIn(p + 1, Math.min(N, p + 200)) || seen)) { let k = p + 1; while (k < N && isSpace(src.charCodeAt(k))) k++; budget -= k - p; if (k < N) flag('empty', prev ? prev.at : at, i); }
      if (isQuote(d)) p += two ? 2 : 1;
      prev = null; opens = 0; continue;
    }
    let q = 0, e = -1, bare = false;
    for (let tries = 0; tries < 4 && e < 0 && p < N; tries++) {
      const d = src.charCodeAt(p);
      if (isQuote(d)) {
        // (one quote too many before it -- ""name" -- or a stray one)
        for (let j = p; e < 0 && j < p + 3 && isQuote(src.charCodeAt(j)); j++) e = match(a, b, j + 1, d);
        if (e >= 0) q = text ? d : 0; else { e = match(a, b, p, 0); if (e < 0) { p++; gap(a, text ? b : a); } }
      } else {
        e = match(a, b, p, 0); if (e >= 0) { bare = text; break; }
        const k = callAt(p); if (k < 0) break;
        p = k; gap(a, text ? b : a);
      }
    }
    if (!text && e < 0) { const w = /^(?:![01]|void 0|undef|np\.(?:True|False)_)(?![\w$])/.exec(src.slice(p, p + 10)); if (w) { p += w[0].length; prev = null; opens = 0; seen++; continue; } } // (read as true, false or null, and said)
    if (!text) { // (a number or a word: 0x1F and None are written another way; null may be put in)
      let j = e >= 0 ? e : p; while (j < N && (isWord(src.charCodeAt(j)) || (e < 0 && (src.charCodeAt(j) === 46 || src.charCodeAt(j) === 43 || src.charCodeAt(j) === 45)))) j++;
      if (e >= 0) e = j; else {
        budget -= j - p;
        if (j > p && (c !== 110 || WORDS.test(src.slice(p, Math.min(j, p + 12))))) p = j; else if (c === 110 && budget > 0) { budget -= p - from; p = from; }
        prev = null; opens = 0; seen++; continue;
      }
    } else if (e < 0) {
      // (Python's nan: "NaN" is not made up -- nor is it a 'NaN' further on: {'a': nan, 'b': 'NaN'} "had words before it that are gone")
      const py = b - a < 10 && /^-?(?:NaN|Infinity)$/.test(out.slice(a, b)) && /^-?(?:nan|inf)\b/.exec(src.slice(p, p + 5)), k = py ? -1 : find(a, b);
      if (k < 0) { if (py) p += py[0].length; else if (++unfit < 3) flag('made', at, i); prev = null; opens = 0; seen++; continue; }
      if (seen && wordsIn(p, k)) flag('lost', at, i);
      q = k > 0 && isQuote(src.charCodeAt(k - 1)) ? src.charCodeAt(k - 1) : 0; e = match(a, b, k, q); if (e < 0) e = k; gOpen = opens; gSep = true;
    }
    unfit = 0;
    // what stands around it there
    if (text) {
      const d = src.charCodeAt(e);
      // (a key with a quote at an end of it: ""tab": 1, 'type': 'scan, 'cost": 1)
      const odd = key && q && e > 1 && ((own(q, src.charCodeAt(e - 1)) && src.charCodeAt(e - 2) !== 92) || (isQuote(src.charCodeAt(e - 1)) && src.charCodeAt(e - 2) !== 92 && !own(q, d)) || (out.charCodeAt(a) === 92 && out.charCodeAt(a + 1) === 34 && q === 34 && src.charCodeAt(p) === 34 && src.charCodeAt(p + 1) === 34));
      // (a value's: "x“, -- its closing quote a curly one, kept; ""k" -- a quote before it, kept. A number JSON has not -- –1, 1 234 -- !0, undef: a text)
      const curly = q === 34 && e < N && !isQuote(d) && doubles(src.charCodeAt(e - 1)) && src.charCodeAt(e - 1) > 0x2000, twice = !key && q === 34 && src.charCodeAt(p) === 34 && src.charCodeAt(p + 1) === 34 && out.charCodeAt(a) === 92 && out.charCodeAt(a + 1) === 34;
      if (mQuote) flag('quote', at, i); else if (curly) flag('curly', at, i); else if (twice) flag('twice', at, i); else if (bare && !key && !isQuote(d) && b - a < 40 && LIKE.test(out.slice(a, b))) flag('word', at, i); else if (odd) flag('inner', at, i); else if (mEsc) flag('escape', at, i); else if (q && mInner) flag('inner', at, i); else if (q && mLine) flag('lines', at, i);
      else if (q && isQuote(d) && e + 1 < N) { // (its closing quote, one that opens the next)
        let k = b - 1; while (k > a && (isSpace(out.charCodeAt(k)) || (out.charCodeAt(k) === 110 && out.charCodeAt(k - 1) === 92))) k -= out.charCodeAt(k) === 110 ? 2 : 1;
        const l = out.charCodeAt(k), x = src.charCodeAt(e + 1);
        if ((l === 44 || l === 58) && !isSpace(x) && !isPunct(x) && x !== 47 && x !== 35) flag('tail', at, i);
      } else if (bare && !key && !isQuote(d) && b - a < 40) { const w = out.slice(a, b); if (WORDS.test(w) || (/[_n]/.test(w) && NUMBER.test(w))) flag('word', at, i); }
    }
    // (or a text one quote of which is nowhere, its second half the next value: ["a, b] and [a, b"])
    if (prev && !opens && ((!gSep && !gParen && ((bare && !key) || (prev.bare && !prev.key))) || ((prev.open || (prev.bare && !prev.key && isQuote(src.charCodeAt(e)))) && bare && !key))) flag('split', prev.at, i);
    if (seen && (opens < gOpen || opens > gOpen + gParen)) flag('opener', at, i);
    seen++;
    const shut = isQuote(src.charCodeAt(e)); p = q && shut ? e + 1 : e; prev = { bare, key, at, open: q > 0 && !shut && !key }; opens = 0;
  }
  return { n, first, kinds };
}

const LIKE = /^(?:undef|![01]|void 0|(?=[^]*[^\x21-\x7e])[-+\u2012-\u2015\u2212]?\p{Nd}[\p{Nd}\s.,]*)$/u; // (a number with a dash for its minus, a space in it, another script's digits)
const SAID = { curly: 'ends in a curly quote, kept in it', twice: 'begins with a quote kept in it — one too many?', inner: 'may be more than one value', tail: 'may be more than one value', lines: 'may be more than one value', empty: 'may have been one text', split: 'may have been one text', word: 'had no quotes and became a text', quote: 'had other quotes inside', escape: 'lost a backslash', opener: 'may be in the wrong place', lost: 'had words before it that are gone', made: 'is not in the original' };
// what is said of it, or '': the first place, by its line in the result, and how many more. line: false for one line of many
// (JSON Lines: each kind once, js/repair-lines.js counts them)
export function checkSaid(r, out, line = true) {
  if (!r.first) return '';
  const { kind, at, to } = r.first, why = SAID[kind];
  if (!line) return `check: ${kind === 'empty' || kind === 'split' ? 'two values' : 'a text'} ${why}`;
  let s = out.slice(at, Math.min(to, at + 400)), one = kind !== 'empty' && kind !== 'split'; if (one) { try { s = String(JSON.parse(s)); } catch { s = s.slice(1); } } // (a number or a word too: {[3 -- a number has no trim)
  s = s.trim().replace(/\s+/g, ' '); if (s.length > 40) s = s.slice(0, /[\ud800-\udbff]/.test(s[39]) ? 39 : 40) + '…';
  let ln = 1; for (let k = out.indexOf('\n'); k >= 0 && k < at; k = out.indexOf('\n', k + 1)) ln++;
  return `check line ${ln.toLocaleString('en-US')}: ${one ? `“${s}”` : s} ${why}${r.n > 1 ? `, and ${(r.n - 1).toLocaleString('en-US')} more place${r.n > 2 ? 's' : ''}` : ''}`;
}
