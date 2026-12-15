// json.place fuzzy match: case-insensitive subsequence scoring with bonuses
// for consecutive runs and word/camelCase starts. Returns null when the query
// is not a subsequence of the text.
import { keyPart } from './path.js';
import { cutText } from './limits.js';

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
export function fold(x) {
  if (x.indexOf('İ') >= 0) x = x.replace(/İ/g, 'i'); // (lower case it is i + a dot above: İstanbul did not find istanbul)
  x = x.toLowerCase();
  if (x.indexOf('ς') >= 0) x = x.replace(/ς/g, 'σ');
  if (x.indexOf('ß') >= 0) x = x.replace(/ß/g, 'ss');
  return MARK.test(x) ? x.normalize('NFC') : x;
}
export const isMark = (code) => (code >= 0x300 && code <= 0x36f) || (code >= 0x1ab0 && code <= 0x1aff) || (code >= 0x1dc0 && code <= 0x1dff) || (code >= 0x20d0 && code <= 0x20ff) || (code >= 0xfe20 && code <= 0xfe2f) || code === 0x3099 || code === 0x309a || (code >= 0x1100 && code <= 0x11ff); // (as MARK: the compact search's pre-filter skipped them)
export function fuzzyScorer(query) {
  if (!query) return () => 0;
  const q = fold(query), m = q.length;
  return (text) => {
    const t = fold(text);
    let qi = 0, score = 0, run = 0, prev = -2, want = q.charCodeAt(0);
    for (let ti = 0; ti < t.length; ti++) {
      if (t.charCodeAt(ti) !== want) continue;
      let bonus = 1;
      if (ti === prev + 1) { run++; bonus += 4 + run * 2; } else { run = 0; }
      if (ti === 0 || isSep(t.charCodeAt(ti - 1), t[ti - 1])) bonus += 6;
      else if (text[ti] !== t[ti] && text[ti - 1] === t[ti - 1]) bonus += 3; // camelCase
      score += bonus;
      prev = ti;
      if (++qi === m) break;
      want = q.charCodeAt(qi);
    }
    if (qi < m) return null;
    // prefer shorter targets and earlier first match
    return score - Math.floor(t.length / 8);
  };
}

// Search the tree for query over keys and primitive values. Returns the cap
// best matches by score (ties: in document order) -- the whole tree read, the
// best kept as it goes (topMatches). Each: {node, path, kind, score, preview}.
export function searchTree(root, query, opts = {}) {
  const cap = Math.max(1, opts.cap ?? 500);
  const top = topMatches(cap), score = fuzzyScorer(query);
  const parts = [];
  walk(root);
  return top.result();

  function consider(node, text, kind) {
    const s = score(text);
    if (s === null || !top.wants(s)) return;
    top.add({ node, path: parts.slice(), kind, score: s, preview: text.length > 120 ? cutText(text, 120) + '…' : text });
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
