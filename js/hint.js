// json.place object hints: a collapsed object's row in the tree says which one
// it is ("name: item 123"), so a long array of objects reads as more than its
// indexes. One rule for both trees (tree-query.js descOf, compact-query.js
// descC): of the first HINT_SCAN members, the first whose key names it (in
// HINT_KEYS' order), else the first scalar member; none, no hint.
import { cutText } from './limits.js';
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
  const s = `${best.key}: ${best.preview}`;
  return s.length > HINT_LEN ? cutText(s, HINT_LEN - 1) + '…' : s;
}
