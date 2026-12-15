// json.place related-values census: for a field selected inside an array
// (e.g. items[0].status), show the distribution of that field across ALL the
// array's elements — value counts, nulls and missing — to surface edge cases.
// Pure; operates on the parsed tree. (JSON Hero's "related values".)
import { resolvePath, formatPath, lastMember } from './path.js';
const resolveLast = (node, parts) => {
  for (const p of parts) {
    if (!node) return null;
    if (p.index !== undefined) { if (node.type !== 'array' || p.index >= node.children.length) return null; node = node.children[p.index]; continue; }
    if (node.type !== 'object') return null;
    const m = lastMember(node.children, p.key);
    if (!m) return null;
    node = node.children[m.i].node;
  }
  return node ?? null;
};
import { cutText } from './limits.js';
import { numberKey } from './tree-query.js';

const DISTINCT_CAP = 50;
const SHOWN = 120; // (a value's text, as a table cell's)

export function relatedValues(root, parts) {
  // the last array index in the path identifies the array to census over
  let k = -1;
  for (let i = 0; i < parts.length; i++) if (parts[i].index !== undefined) k = i;
  if (k < 0) {
    const node = resolvePath(root, parts);
    return { arrayPath: null, fieldPath: formatPath(parts), total: node ? 1 : 0, missing: node ? 0 : 1, nulls: 0, values: node ? [{ value: shown(cellKey(node)), count: 1 }] : [] };
  }
  const arrayParts = parts.slice(0, k);
  const fieldParts = parts.slice(k + 1);
  const arr = resolvePath(root, arrayParts);
  if (!arr || arr.type !== 'array') return { arrayPath: formatPath(arrayParts), fieldPath: formatPath(fieldParts), total: 0, missing: 0, nulls: 0, values: [] };
  // (strings counted by their own value -- no JSON copy of each, a long one
  // held twice -- and the others by their text)
  const strings = new Map(), others = new Map();
  let missing = 0, nulls = 0, order = 0;
  const selIndex = parts[k].index;
  for (let ix = 0; ix < arr.children.length; ix++) {
    const el = arr.children[ix];
    // (a repeated key's last member in each item, as JSONPath, the table and
    // jq read it: the first was counted -- 1 where they had 2. The selected
    // item by the member selected: it was counted "missing")
    const node = !fieldParts.length ? el : ix === selIndex ? resolvePath(el, fieldParts) : resolveLast(el, fieldParts);
    if (!node) { missing++; continue; }
    if (node.type === 'null') nulls++;
    // (a number by its value: -0 and 0, 1.0 and 1, 1E5 and 1e5 one value, shown as first written)
    const [m, key] = node.type === 'string' ? [strings, node.value] : [others, node.type === 'number' ? 'n' + numberKey(node.raw) : cellKey(node)];
    const e = m.get(key);
    if (e) e.count++; else m.set(key, { count: 1, first: order++, text: node.type === 'string' ? null : cellKey(node) });
  }
  // (most first; a tie in the order the values first appear)
  const all = [...[...strings].map(([v, e]) => ({ v, s: true, ...e })), ...[...others].map(([, e]) => ({ v: e.text, s: false, ...e }))];
  all.sort((a, b) => b.count - a.count || a.first - b.first);
  // (the first DISTINCT_CAP, each cut as a table cell is)
  const values = all.slice(0, DISTINCT_CAP).map(({ v, s, count }) => ({ value: s ? (v.length > SHOWN ? JSON.stringify(cutText(v, SHOWN)) + '…' : JSON.stringify(v)) : shown(v), count }));
  return {
    arrayPath: formatPath(arrayParts), fieldPath: formatPath(fieldParts),
    total: arr.size, missing, nulls,
    values, distinct: all.length,
  };
}

function shown(t) { return t.length > SHOWN + 3 ? cutText(t, SHOWN) + '…' : t; }

function cellKey(node) {
  switch (node.type) {
    case 'string': return JSON.stringify(node.value);
    case 'number': return node.raw;
    case 'boolean': return String(node.value);
    case 'null': return 'null';
    // (a container by what it holds, compactly -- by its size alone, 150,000
    // distinct objects were one value "{2} × 150000"; past 1,000 members or
    // nested too deep, still by its size)
    case 'object': case 'array': return contentKey(node) ?? (node.type === 'object' ? `{${node.size}}` : `[${node.size}]`);
    default: return 'invalid';
  }
}
function contentKey(node) {
  if (node.size > 1000) return null;
  try { return compact(node); } catch { return null; } // (RangeError: too deep)
}
function compact(n) {
  switch (n.type) {
    case 'object': return '{' + n.children.map((c) => JSON.stringify(c.key ?? '') + ':' + compact(c.node)).join(',') + '}';
    case 'array': return '[' + n.children.map(compact).join(',') + ']';
    case 'string': return JSON.stringify(n.value);
    case 'number': return n.raw;
    case 'boolean': return String(n.value);
    default: return 'null';
  }
}