// json.place fuzzy match: case-insensitive subsequence scoring with bonuses
// for consecutive runs and word/camelCase starts. Returns null when the query
// is not a subsequence of the text.
import { keyPart } from './path.js';
import { cutText } from './limits.js';
import { hiddenRe, HIDDEN_CHARS } from './hidden.js';

export function fuzzyScore(query, text) {
  return fuzzyScorer(query)(text);
}
// (a word starts after one of these: /[\s._\-/]/, by char code below 128)
const SEP = /[\s._\-/]/;
const isSep = (code, ch) => (code < 128 ? code === 32 || (code >= 9 && code <= 13) || code === 46 || code === 95 || code === 45 || code === 47 : SEP.test(ch));
// fuzzyScore for one query, over many texts (a search: the query folded once)
// (and kana voicing marks, Hangul jamo: が as か + ゛, 한 as its jamo -- NFD
// file names from a Mac -- not found)
const MARK = /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f\u3099\u309a\u1100-\u11ff]/;
// (lower case, and one letter as one form: final sigma as σ -- toLowerCase
// makes a word-final Σ "ς", a query's lone Σ "σ"; é composed or as e + its
// accent; ß as ss -- 'é' did not find "e\u0301", 'strasse' "Straße")
const LIG = ['ff', 'fi', 'fl', 'ffi', 'ffl', 'st', 'st'], LIG_RE = /[\ufb00-\ufb06]/, LIG_G = /[\ufb00-\ufb06]/g; // (the Latin ligatures U+FB00-FB06)
const WIDE = /[\uff01-\uff5e]/, WIDE_G = /[\uff01-\uff5e]/g; // (full-width ASCII as ASCII: "json" did not find "ＪＳＯＮ")
export function fold(x) {
  if (WIDE.test(x)) x = x.replace(WIDE_G, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (x.indexOf('İ') >= 0) x = x.replace(/İ/g, 'i'); // (lower case it is i + a dot above: İstanbul did not find istanbul)
  x = x.toLowerCase();
  if (x.indexOf('ς') >= 0) x = x.replace(/ς/g, 'σ');
  if (x.indexOf('ß') >= 0) x = x.replace(/ß/g, 'ss');
  if (LIG_RE.test(x)) x = x.replace(LIG_G, (c) => LIG[c.charCodeAt(0) - 0xfb00]); // (ﬁ as fi, as ß as ss: "file" did not find "ﬁle")
  if (x.indexOf('ı') >= 0) x = x.replace(/ı/g, 'i'); // (dotless ı as i: ILIK, lower case "ilik", did not find "ılık")
  if (MARK.test(x)) { x = x.normalize('NFC'); if (x.indexOf('i\u0307') >= 0) x = x.replace(/i\u0307/g, 'i'); } // (İ typed as I + its dot: no one character, it did not find İstanbul)
  // (a letter with an accent as the letter, one for one -- "cafe" did not find
  // "café" -- and any space as a space: "new york" did not find a no-break
  // space, a tab, a line break between them. Lengths kept: a match's place in
  // the text is its place in the fold)
  if (ACCENTED.test(x)) x = x.replace(ACCENTED_G, baseOf);
  if (SPACE.test(x)) x = x.replace(SPACE_G, ' ');
  return x;
}
const ACCENTED = /[\u00c0-\u024f\u0386-\u03ce\u0400-\u04ff\u1e00-\u1eff]/, ACCENTED_G = /[\u00c0-\u024f\u0386-\u03ce\u0400-\u04ff\u1e00-\u1eff]/g; // (Cyrillic too: "елка" did not find "ёлка")
const SPACE = /[\t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/, SPACE_G = /[\t\n\v\f\r\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g;
const bases = new Map(), KEEP = new Set(['й', 'Й', 'ў', 'Ў']);
// (é: e and its accent apart -- the e; ø, đ, ł, æ, which part into none: as they are)
function baseOf(c) {
  let b = bases.get(c);
  if (b === undefined && KEEP.has(c)) b = c; // (й, ў: letters of their own, not и, у with a mark -- "мой" found "мои" first)
  if (b === undefined) { const d = c.normalize('NFD'); b = d.length > 1 && /^[\u0300-\u036f]+$/.test(d.slice(1)) ? d[0] : c; bases.set(c, b); }
  return b;
}
export const isMark = (code) => (code >= 0x300 && code <= 0x36f) || (code >= 0x1ab0 && code <= 0x1aff) || (code >= 0x1dc0 && code <= 0x1dff) || (code >= 0x20d0 && code <= 0x20ff) || (code >= 0xfe20 && code <= 0xfe2f) || code === 0x3099 || code === 0x309a || (code >= 0x1100 && code <= 0x11ff); // (as MARK: the compact search's pre-filter skipped them)
export function fuzzyScorer(query) {
  if (!query) return () => 0;
  const q = fold(query), m = q.length;
  // (a substring is scored where it stands, as one run; otherwise the
  // letters as they first come, charged for the gaps when they spread wide
  // -- "mode" over a sentence: weak, not dropped -- "acdn" for
  // applicationConfigurationDisplayName)
  const span = m * 3 + 4;
  const scorer = (text) => {
    const t = fold(text);
    const sub = m > 1 ? t.indexOf(q) : -1;
    // (no object a try: 1.75x the time was its allocation; rFirst/rLast its place)
    let bs = scoreFrom(t, text, sub >= 0 ? sub : 0);
    if (bs === null) return null;
    // (whole, as one run, over its letters scattered on word starts: "id" in
    // uuid scored 8 against i_d's 14, "log" in catalog 17 against l_o_g's 21)
    if (sub >= 0) bs += m * 4;
    let at = rFirst;
    if (sub < 0 && rLast - rFirst >= span) bs -= Math.floor((rLast - rFirst + 1 - m) / 4); // (no second try: it cost 75% on prose)
    // (where it matched, in the text's own units: a fold of another length
    // -- ß as ss, NFD accents -- found by the longest start whose fold is no
    // longer than the place: "Bello" after a ß was cut from the preview)
    // (found only when read -- a kept match's preview: a search of 8 MB of
    // German prose ran at 140% of its time before, folding prefixes for
    // matches it then dropped)
    if (t.length === text.length) { atNow = at; pendT = null; } else { pendT = text; pendF = t; pendAt = at; }
    // (the exact key first: "foo" over "fooBar"; a long text charged at most 16 --
    // "timeout" whole in an 840-character text came after its letters scattered in keys)
    return bs + (t === q ? (text === query ? 11 : 10) : 0) - Math.min(16, Math.floor(t.length / 8)); // (as typed, first: timeout over TIMEOUT for "timeout")
  };
  let rFirst = -1, rLast = -1;
  let atNow = 0, pendT = null, pendF = '', pendAt = 0;
  Object.defineProperty(scorer, 'at', {
    get() { if (pendT !== null) { atNow = placeIn(pendT, pendF, pendAt); pendT = null; } return atNow; },
    set(v) { atNow = v; pendT = null; },
  });
  return scorer;
  function scoreFrom(t, text, from) {
    let qi = 0, score = 0, run = 0, prev = -2, first = -1, want = q.charCodeAt(0);
    for (let ti = from; ti < t.length; ti++) {
      if (t.charCodeAt(ti) !== want) continue;
      // (a character of two units as both: half of 😁 and half of another
      // made 😀)
      if (want >= 0xd800 && want < 0xdc00 && t.charCodeAt(ti + 1) !== q.charCodeAt(qi + 1)) continue;
      if (want >= 0xdc00 && want < 0xe000 && ti !== prev + 1) continue;
      if (first < 0) first = ti;
      let bonus = 1;
      if (ti === prev + 1) { run++; bonus += 4 + run * 2; } else { run = 0; }
      if (ti === 0 || isSep(t.charCodeAt(ti - 1), t[ti - 1])) bonus += 6;
      else if (ti !== prev + 1 && text[ti] !== t[ti] && text[ti - 1] === t[ti - 1]) bonus += 3; // camelCase, where the letters jump to it (inside a run, a capital: tiMeOut over timeout for "timeout")
      score += bonus;
      prev = ti;
      if (++qi === m) break;
      want = q.charCodeAt(qi);
    }
    if (qi < m) return null;
    rFirst = first; rLast = prev;
    return score;
  }
}
// Where a place in the fold t of text is in text itself: the longest start
// whose fold is no longer than the place. When lower case keeps the length,
// one walk to it -- a character with the marks after it (é as e + its accent,
// Hangul jamo) folded together, ß as 2, any other as 1; otherwise searched
// among starts near it (a fold at most triples or halves a length) -- not
// prefixes of the whole text: 150 ms for one 4 MB string, 400% on NFD prose.
// (not where NFC composes what isMark does not hold, or a lone character
// grows: Indic nukta forms and vowel signs, Tibetan, Myanmar, Balinese, Hebrew
// presentation forms, leading Hangul jamo, musical symbols, the astral Brahmic
// scripts U+11000-11BFF (Kaithi, Chakma, Grantha, Tirhuta...) -- searched)
const COMPOSES = /[ऀ-෿ༀ-႟ᄀ-ᅟᬀ-᭿⫝̸יִ-ﭏ\ud804-\ud806\ud834]/;
function placeIn(text, t, at) {
  if (text.toLowerCase().length === text.length && !COMPOSES.test(text)) {
    const k = walkTo(text, at);
    // (checked: a composition the walk does not know of -- Arabic hamza
    // marks, CJK compatibility forms -- put the preview 300 places early)
    if (fold(text.slice(0, k)).length <= at && (k === text.length || fold(text.slice(0, k + 1)).length > at)) return past(text, k, at);
  }
  let lo = 0, hi = Math.min(text.length, 3 * at + 64);
  if (hi < text.length && fold(text.slice(0, hi)).length <= at) hi = text.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (fold(text.slice(0, mid)).length <= at) lo = mid; else hi = mid - 1; }
  // (a prefix's fold is not monotone: a sign that composes with the letter
  // before it -- Kaithi, Chakma -- makes the longer prefix fold shorter; the
  // few starts past the search's are tried too)
  return past(text, lo, at);
}
// (only in a text that holds what composes or shrinks outside the walk's
// groups -- Arabic signs, the astral Brahmic scripts, CJK compatibility
// forms: elsewhere the walk and the search are right, and the four folds
// cost 160% on NFD prose, 220% with one 中 or dash in it. The whole text,
// not the next few: an accent at its end normalizes all before it)
const SHRINKS = /[\u0600-\u06ff\ud804-\ud806\ud87e]/;
function past(text, k, at) {
  if (!SHRINKS.test(text)) return k;
  for (let j = k + 2, end = Math.min(text.length, k + 6); j <= end; j++) if (fold(text.slice(0, j)).length <= at) k = j;
  return k;
}
function walkTo(text, at) {
  let k = 0, f = 0;
  while (k < text.length) {
    let e = k + 1;
    while (e < text.length && isMark(text.charCodeAt(e))) e++;
    const c = text.charCodeAt(k);
    const w = e === k + 1 ? (c === 0xdf || c === 0x1e9e ? 2 : c >= 0xfb00 && c <= 0xfb06 ? LIG[c - 0xfb00].length : 1) : fold(text.slice(k, e)).length; // (ẞ lower is ß; ﬃ is 3)
    if (f + w > at) {
      // (part of it may still fit: x + a mark that does not compose)
      for (let j = e - 1; j > k; j--) if (f + fold(text.slice(k, j)).length <= at) return j;
      break;
    }
    f += w; k = e;
  }
  return k;
}
// A match's preview: the text from a little before where it matched (a
// "NEEDLE" after 5,000 z's showed z's only), hidden characters by code point
// and line breaks as ⏎, as the tree shows them (a U+202E in a preview turned
// "abc‮def" around)
const HIDDEN = hiddenRe(); // (hidden.js: the one list)
const PLAIN_NOT = new RegExp(`[\\n\\r\\t${HIDDEN_CHARS}]`); // (a tab too: shown as ⇥, as the tree and graph show it)
export const shownText = (s) => s.replace(/\r\n|[\n\r]/g, '⏎').replace(/\t/g, '⇥').replace(HIDDEN, (c) => '<U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '>');
// (shown first, then cut: 200 NULs made a 961-character preview)
export function matchPreview(text, at) {
  if (text.length <= 120 && !PLAIN_NOT.test(text)) return text; // (most: short, nothing to show differently -- 77% of a search's time was this)
  // (20 shown characters before the match, as they are shown: 200 NULs before
  // "needle" were 20 characters, 160 shown, and the cut at 120 dropped it)
  let from = 0;
  // (past 60 as written, or as shown -- a CRLF shows as one ⏎: "x"*1000 + CRLF + "needle" kept from 0, the match cut off)
  if (at > 60 || shownText(text.slice(0, at)).length > 60) { from = at; for (let w = 0; from > 0 && w < 20;) { from -= text[from - 1] === '\n' && text[from - 2] === '\r' ? 2 : 1; w += shownText(text[from]).length; } } // (a CRLF one ⏎, as shown)
  if (from && (text.charCodeAt(from) & 0xfc00) === 0xdc00) from--;
  const s = shownText((from ? text.slice(from, from + 240) : text.slice(0, 240)));
  const long = s.length > 120 || text.length - from > 240;
  let cut = s.length > 120 ? s.slice(0, (s.charCodeAt(119) & 0xfc00) === 0xd800 ? 119 : 120) : s; // (not half a 😀 at the cut)
  const lt = cut.lastIndexOf('<U+'); if (lt >= 0 && lt > cut.length - 9 && cut.indexOf('>', lt) < 0) cut = cut.slice(0, lt);
  return (from ? '…' : '') + (s.length > 120 ? cutText(cut, cut.length) : cut) + (long ? '…' : '');
}
// (a JSON preview's hidden characters as JSON escapes: valid JSON still, and
// not the same as a text "<U+2028>")
export const jsonShown = (s) => s.replace(HIDDEN, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

// Search the tree for query over keys and primitive values. Returns the cap
// best matches by score (ties: in document order) -- the whole tree read, the
// best kept as it goes (topMatches). Each: {node, path, kind, score, preview}.
export function searchTree(root, query, opts = {}) {
  const cap = Math.max(1, opts.cap ?? 500);
  const top = topMatches(cap), score = fuzzyScorer(query);
  const parts = [];
  let total = 0; // (every match counted, not the cap kept: "of 500 or more" for 2 million)
  walk(root);
  return Object.assign(top.result(), { total });

  function consider(node, text, kind) {
    const s = score(text);
    if (s !== null) total++;
    if (s === null || !top.wants(s)) return;
    top.add({ node, path: parts.slice(), kind, score: s, preview: matchPreview(text, score.at || 0) });
  }
  function walk(node) {
    if (node.type === 'object') {
      for (let i = 0; i < node.children.length; i++) {
        const c = node.children[i];
        parts.push(keyPart(node.children, i));
        if (c.key != null) consider(c.node, c.key, 'key');
        walk(c.node);
        parts.pop();
      }
    } else if (node.type === 'array') {
      for (let i = 0; i < node.children.length; i++) {
        parts.push({ index: i });
        walk(node.children[i]);
        parts.pop();
      }
    } else if (node.type === 'string') consider(node, node.value, 'value');
    else if (node.type === 'number') consider(node, node.raw, 'value');
    // (true, false and null too: "true" found no match in {"t": true})
    else if (node.type === 'boolean') consider(node, String(node.value), 'value');
    else if (node.type === 'null') consider(node, 'null', 'value');
  }
}
// The cap best matches seen: past 2 x cap they are sorted and cut to cap, and
// a match must then beat the cap-th's score (a tie comes later in the
// document: it loses) -- so a weak match's path and preview are not made.
export function topMatches(cap) {
  let list = [], floor = -Infinity;
  const cut = () => { list.sort((a, b) => b.score - a.score); if (list.length > cap) list.length = cap; if (list.length === cap) floor = list[cap - 1].score; };
  return {
    wants: (score) => score > floor,
    add(m) { list.push(m); if (list.length >= 2 * cap) cut(); },
    result() { cut(); return list; },
  };
}
