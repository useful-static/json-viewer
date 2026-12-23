// json.place object hints: a collapsed object's row in the tree says which one
// it is ("name: item 123"), so a long array of objects reads as more than its
// indexes. One rule for both trees (tree-query.js descOf, compact-query.js
// descC): of the first HINT_SCAN members, the first whose key names it (in
// HINT_KEYS' order), else the first scalar member; none, no hint.
import { cutText } from './limits.js';
// ("{3}" and "[2]" too, as tree-view.js: unquoted they read as sizes)
const LOOKS_TYPED = /^(?:|null|true|false|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?(?:NaN|Infinity)|\{\d+\}|\[\d+\])$/;
export const HINT_SCAN = 16;
const HINT_KEYS = ['name', 'title', 'label', 'id', 'key', 'type'];
const HINT_LEN = 40;

// members: [{ key, type, preview }] (the first HINT_SCAN, in order; preview
// is a scalar's text, undefined for a container)
export function pickHint(members) {
  let best = null, rank = HINT_KEYS.length;
  for (const m of members) {
    if (m.preview === undefined || m.type === 'error') continue;
    const r = HINT_KEYS.indexOf(String(m.key).toLowerCase());
    if (r >= 0 && r < rank) { best = m; rank = r; }
    else if (!best) best = m;
  }
  if (!best) return undefined;
  // (a string that reads as another type quoted, as the tree quotes it:
  // "id: 10" was the same for the string "10" and the number)
  const pv = String(best.preview), bare = pv.endsWith('…') ? pv.slice(0, -1) : pv;
  const s = `${best.key}: ${best.type === 'string' && LOOKS_TYPED.test(bare.trim()) ? JSON.stringify(pv) : pv}`;
  return s.length > HINT_LEN ? cutText(s, HINT_LEN - 1) + '…' : s;
}
