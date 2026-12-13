// json.place fuzzy match: case-insensitive subsequence scoring with bonuses
// for consecutive runs and word/camelCase starts. Returns null when the query
// is not a subsequence of the text.
import { keyPart } from './path.js';

export function fuzzyScore(query, text) {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let qi = 0, score = 0, run = 0, prev = -2;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] !== q[qi]) continue;
    let bonus = 1;
    if (ti === prev + 1) { run++; bonus += 4 + run * 2; } else { run = 0; }
    if (ti === 0 || /[\s._\-/]/.test(t[ti - 1])) bonus += 6;
    else if (text[ti] !== t[ti] && text[ti - 1] === t[ti - 1]) bonus += 3; // camelCase
    score += bonus;
    prev = ti;
    qi++;
  }
  if (qi < q.length) return null;
  // prefer shorter targets and earlier first match
  score -= Math.floor(t.length / 8);
  return score;
}

// Search the tree for query over keys and primitive values. Returns matches
// sorted by score, capped. Each: {node, path, kind, score, preview}.
export function searchTree(root, query, opts = {}) {
  const cap = opts.cap ?? 500;
  const matches = [];
  const parts = [];
  walk(root);
  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, cap);

  function consider(node, text, kind) {
    const s = fuzzyScore(query, text);
    if (s === null) return;
    matches.push({ node, path: parts.slice(), kind, score: s, preview: text.length > 120 ? text.slice(0, 120) + '…' : text });
  }
  function walk(node) {
    if (matches.length > cap * 4) return;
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
  }
}