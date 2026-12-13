// json.place CSV export: flatten an array of objects (or a single object) to
// CSV. Columns are the union of keys (discovered over a sample so a huge array
// stays bounded); every item is a row. Nested values are JSON-encoded into the
// cell as compact JSON AS WRITTEN: numbers verbatim (a big integer or 1.10
// stays exact), every member kept. It reads back (csv-import.js) as the same
// rows: a string that would read as another value -- "42", "true", "null",
// "" -- is quoted, null is an empty cell (a one-column row of one: null); a repeated key's cell is its last
// member's (as JSON.parse keeps); items that are no object, among objects,
// fill a "value" column. (A string that is itself the JSON of an object or
// array reads back as that value: a nested value's cell is that text.)
// Pure; operates on the parsed tree.
// (compact-query csvC writes the same CSV from the compact tree.)
export const COLUMN_SAMPLE = 1000;

export function toCSV(node, opts = {}) {
  if (!node) return '';
  const items = node.type === 'array' ? node.children : [node];
  const columns = discoverColumns(items, opts.columnSample ?? COLUMN_SAMPLE);
  const lines = [columns.map(csvHeader).join(',')];
  for (const el of items) {
    const row = columns.map((col) => cellOut(el, col));
    lines.push(row.length === 1 && row[0] === '' ? 'null' : row.join(',')); // (one column: an empty row is a blank line, which reads as no row)
  }
  return lines.join('\n') + '\n';
}

function discoverColumns(items, sample) {
  const cols = [];
  const seen = new Set();
  let objectItems = 0, scalars = 0;
  for (let i = 0; i < items.length && i < sample; i++) {
    const el = items[i];
    if (el.type !== 'object' && el.type !== 'array') scalars++;
    if (el.type === 'object') {
      objectItems++;
      for (const c of el.children) {
        const k = c.key ?? '';
        if (!seen.has(k)) { seen.add(k); cols.push(k); }
      }
    }
  }
  if (!objectItems) return ['value'];
  if (scalars && !seen.has('value')) cols.push('value');
  return cols;
}

// one item's cell in column col, as written in the CSV
function cellOut(item, col) {
  if (item.type !== 'object') return col === 'value' ? scalarCell(item) : '';
  const c = item.children.findLast((c) => (c.key ?? '') === col);
  if (!c) return '';
  const n = c.node;
  if (n.type === 'object' || n.type === 'array') return csvCell(nestedJSON(n));
  return scalarCell(n);
}

function scalarCell(n) {
  switch (n.type) {
    case 'string': return csvString(n.value);
    case 'number': return n.raw;
    case 'boolean': return String(n.value);
    default: return ''; // (null; a container where a scalar goes)
  }
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/; // (csv-import's)
// a column's name: "" quoted (unquoted, an empty name reads as "column N")
export function csvHeader(k) { return k === '' ? '""' : csvCell(k); }
// a string's cell: quoted when, unquoted, it would read back as another value
export function csvString(s) {
  if (s === '' || s === 'true' || s === 'false' || s === 'null' || NUMBER.test(s)) return '"' + s + '"';
  return csvCell(s);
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