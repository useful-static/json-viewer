// json.place related-values census: for a field selected inside an array
// (e.g. items[0].status), show the distribution of that field across ALL the
// array's elements — value counts, nulls and missing — to surface edge cases.
// Pure; operates on the parsed tree. (JSON Hero's "related values".)
import { resolvePath, formatPath } from './path.js';

const DISTINCT_CAP = 50;

export function relatedValues(root, parts) {
  // the last array index in the path identifies the array to census over
  let k = -1;
  for (let i = 0; i < parts.length; i++) if (parts[i].index !== undefined) k = i;
  if (k < 0) {
    const node = resolvePath(root, parts);
    return { arrayPath: null, fieldPath: formatPath(parts), total: node ? 1 : 0, missing: node ? 0 : 1, nulls: 0, values: node ? [{ value: cellKey(node), count: 1 }] : [] };
  }
  const arrayParts = parts.slice(0, k);
  const fieldParts = parts.slice(k + 1);
  const arr = resolvePath(root, arrayParts);
  if (!arr || arr.type !== 'array') return { arrayPath: formatPath(arrayParts), fieldPath: formatPath(fieldParts), total: 0, missing: 0, nulls: 0, values: [] };
  const counts = new Map();
  let missing = 0, nulls = 0;
  for (const el of arr.children) {
    const node = fieldParts.length ? resolvePath(el, fieldParts) : el;
    if (!node) { missing++; continue; }
    if (node.type === 'null') nulls++;
    const key = cellKey(node);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const values = [...counts.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
  return {
    arrayPath: formatPath(arrayParts), fieldPath: formatPath(fieldParts),
    total: arr.size, missing, nulls,
    values: values.slice(0, DISTINCT_CAP), distinct: values.length,
  };
}

function cellKey(node) {
  switch (node.type) {
    case 'string': return JSON.stringify(node.value);
    case 'number': return node.raw;
    case 'boolean': return String(node.value);
    case 'null': return 'null';
    case 'object': return `{${node.size}}`;
    case 'array': return `[${node.size}]`;
    default: return 'invalid';
  }
}