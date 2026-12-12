// json.place CSV export: flatten an array of objects (or a single object) to
// CSV. Columns are the union of keys (discovered over a sample so a huge array
// stays bounded); every item is a row. Nested values are JSON-encoded into the
// cell as compact JSON AS WRITTEN: numbers verbatim (a big integer or 1.10
// stays exact), every member kept. Pure; operates on the parsed tree.
// (compact-query csvC writes the same CSV from the compact tree.)
export const COLUMN_SAMPLE = 1000;

export function toCSV(node, opts = {}) {
  if (!node) return '';
  const items = node.type === 'array' ? node.children : [node];
  const columns = discoverColumns(items, opts.columnSample ?? COLUMN_SAMPLE);
  const lines = [columns.map(csvCell).join(',')];
  for (const el of items) {
    const row = columns.map((col) => csvCell(cellValue(el, col)));
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}

function discoverColumns(items, sample) {
  const cols = [];
  const seen = new Set();
  let objectItems = 0;
  for (let i = 0; i < items.length && i < sample; i++) {
    const el = items[i];
    if (el.type === 'object') {
      objectItems++;
      for (const c of el.children) {
        const k = c.key ?? '';
        if (!seen.has(k)) { seen.add(k); cols.push(k); }
      }
    }
  }
  if (!objectItems) return ['value'];
  return cols;
}

function cellValue(item, col) {
  if (col === 'value' && item.type !== 'object') return primitive(item);
  if (item.type !== 'object') return '';
  const c = item.children.find((c) => (c.key ?? '') === col);
  if (!c) return '';
  const n = c.node;
  if (n.type === 'object' || n.type === 'array') return nestedJSON(n);
  return primitive(n);
}

function primitive(n) {
  switch (n.type) {
    case 'string': return n.value;
    case 'number': return n.raw;
    case 'boolean': return String(n.value);
    case 'null': return '';
    default: return '';
  }
}

function nestedJSON(n) {
  switch (n.type) {
    case 'object': return '{' + n.children.map((c) => JSON.stringify(c.key ?? '') + ':' + nestedJSON(c.node)).join(',') + '}';
    case 'array': return '[' + n.children.map(nestedJSON).join(',') + ']';
    case 'string': return JSON.stringify(n.value);
    case 'number': return n.raw;
    case 'boolean': return String(n.value);
    default: return 'null';
  }
}

export function csvCell(v) {
  const s = String(v ?? '');
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    if (ch === 34 || ch === 44 || ch === 10 || ch === 13) return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}