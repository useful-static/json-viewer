// json.place CSV export: flatten an array of objects (or a single object) to
// CSV. Columns are the union of keys (discovered over a sample so a huge array
// stays bounded); every item is a row. Nested values are JSON-encoded into the
// cell. Pure; operates on the parsed tree.
const COLUMN_SAMPLE = 1000;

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
  if (n.type === 'object' || n.type === 'array') return JSON.stringify(nodeToPlain(n));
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

function nodeToPlain(n) {
  switch (n.type) {
    case 'object': { const o = {}; for (const c of n.children) o[c.key ?? ''] = nodeToPlain(c.node); return o; }
    case 'array': return n.children.map(nodeToPlain);
    case 'string': return n.value;
    case 'number': return Number(n.raw);
    case 'boolean': return n.value;
    default: return null;
  }
}

export function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}