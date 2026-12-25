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

const CENSUS_MAX = 500000;
export function relatedValues(root, parts) {
  // the last array index in the path identifies the array to census over
  let k = -1;
  for (let i = 0; i < parts.length; i++) if (parts[i].index !== undefined) k = i;
  if (k < 0) {
    const node = resolvePath(root, parts);
    // (by its size: written out whole it was the document, 10 s for one never shown)
    return { arrayPath: null, fieldPath: formatPath(parts), total: node ? 1 : 0, missing: node ? 0 : 1, nulls: 0, values: node ? [{ value: sizeKey(node), count: 1 }] : [] };
  }
  const arrayParts = parts.slice(0, k);
  const fieldParts = parts.slice(k + 1);
  const arr = resolvePath(root, arrayParts);
  if (!arr || arr.type !== 'array') return { arrayPath: formatPath(arrayParts), fieldPath: formatPath(fieldParts), total: 0, missing: 0, nulls: 0, values: [] };
  // (strings counted by their own value -- no JSON copy of each, a long one
  // held twice -- and the others by their text)
  const strings = new Map(), others = new Map();
  let missing = 0, nulls = 0, order = 0;
  // (objects and arrays by what they hold, read as values -- member order,
  // 1.0 and 1, a repeated key's last -- within a budget of nodes read; past
  // it, by their size, and said: 1.5 million items written out took 8 s)
  const budget = { left: KEY_BUDGET };
  let coarse = false;
  const selIndex = parts[k].index;
  // (the first CENSUS_MAX items, said: 8M took 12 s, and the next selection's
  // Insight waited behind it in the worker -- 24 s)
  const read = Math.min(arr.children.length, CENSUS_MAX);
  for (let ix = 0; ix < read; ix++) {
    const el = arr.children[ix];
    // (a repeated key's last member in each item, as JSONPath, the table and
    // jq read it: the first was counted -- 1 where they had 2. The selected
    // item by the member selected: it was counted "missing")
    // (the selected item too by its last: by the member selected, {"s":"a","s":"b"} counted "a" x 3 from its first "s" and
    // "a" x 2, "b" x 1 from its second -- one field, two counts)
    const node = !fieldParts.length ? el : resolveLast(el, fieldParts) ?? (ix === selIndex ? resolvePath(el, fieldParts) : null);
    if (!node) { missing++; continue; }
    if (node.type === 'null') nulls++;
    // (a number by its value: -0 and 0, 1.0 and 1, 1E5 and 1e5 one value, shown as first written)
    let key;
    if (node.type === 'string') key = node.value;
    else if (node.type === 'object' || node.type === 'array') {
      if (!coarse) { try { key = canon(node, budget); } catch { coarse = true; } }
      if (coarse) key = sizeKey(node);
    } else key = valueKey(node);
    const m = node.type === 'string' ? strings : others;
    const e = m.get(key);
    if (e) e.count++; else m.set(key, { count: 1, first: order++, node: node.type === 'string' ? null : node });
  }
  if (coarse) { // (the containers counted by size from the first one: content and size keys never mixed)
    for (const [k, e] of [...others]) if (e.node.type === 'object' || e.node.type === 'array') {
      others.delete(k); const sk = sizeKey(e.node), x = others.get(sk);
      if (x) { x.count += e.count; x.first = Math.min(x.first, e.first); } else others.set(sk, e);
    }
  }
  // (most first; a tie in the order the values first appear)
  const all = [...[...strings].map(([v, e]) => ({ v, s: true, ...e })), ...[...others].map(([, e]) => ({ s: false, ...e }))];
  all.sort((a, b) => b.count - a.count || a.first - b.first);
  // (the first DISTINCT_CAP, each cut as a table cell is -- written only for these)
  const values = all.slice(0, DISTINCT_CAP).map(({ v, s, node, count }) => ({ value: s ? (v.length > SHOWN ? JSON.stringify(cutText(v, SHOWN)) + '…' : JSON.stringify(v)) : coarse && (node.type === 'object' || node.type === 'array') ? sizeKey(node) : shown(written(node)), count }));
  return {
    arrayPath: formatPath(arrayParts), fieldPath: formatPath(fieldParts),
    total: arr.size, read, missing, nulls,
    values, distinct: all.length, bySize: coarse,
  };
}

function shown(t) { return t.length > SHOWN + 3 ? cutText(t, SHOWN) + '…' : t; }

const KEY_BUDGET = 200000;
const sizeKey = (n) => (n.type === 'object' ? `{${n.size}}` : n.type === 'array' ? `[${n.size}]` : shown(written(n)));
function valueKey(n) {
  switch (n.type) {
    case 'number': return 'n' + numberKey(n.raw);
    case 'boolean': return String(n.value);
    case 'null': return 'null';
    case 'string': return JSON.stringify(n.value);
    default: return 'invalid';
  }
}
// (a container's key: members by name, each name's last, numbers by value;
// RangeError -- nested too deep -- or the budget spent: thrown, by size then)
function canon(n, b) {
  if (--b.left < 0) throw new RangeError('budget');
  if (n.type === 'array') return '[' + n.children.map((c) => canon(c, b)).join(',') + ']';
  if (n.type === 'object') {
    const m = new Map();
    for (const c of n.children) m.set(c.key ?? '', c.node);
    return '{' + [...m.keys()].sort().map((k) => JSON.stringify(k) + ':' + canon(m.get(k), b)).join(',') + '}';
  }
  return valueKey(n);
}
// (as first written, compact, stopped past what is shown)
function written(n) {
  const out = []; let len = 0;
  const put = (t) => { out.push(t); len += t.length; return len > SHOWN + 3; };
  const walk = (x) => {
    switch (x.type) {
      case 'object': if (put('{')) return true; for (let i = 0; i < x.children.length; i++) { const c = x.children[i]; if ((i && put(',')) || put(JSON.stringify(c.key ?? '') + ':') || walk(c.node)) return true; } return put('}');
      case 'array': if (put('[')) return true; for (let i = 0; i < x.children.length; i++) if ((i && put(',')) || walk(x.children[i])) return true; return put(']');
      case 'string': return put(JSON.stringify(x.value.length > SHOWN + 3 ? cutText(x.value, SHOWN + 3) : x.value)); // (a 2 MB string, cut: never sent whole)
      case 'number': return put(x.raw);
      case 'boolean': return put(String(x.value));
      case 'null': return put('null');
      default: return put('invalid');
    }
  };
  try { walk(n); } catch { /* (too deep: what was written) */ }
  return out.join('');
}
