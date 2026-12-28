// json.place CSV export: flatten an array of objects (or a single object) to
// CSV. Columns are the union of keys over every item; every item is a row. An
// array of arrays: each a row of its elements, columns "column 1".. (no
// object among the items). Nested values are JSON-encoded into the
// cell as compact JSON AS WRITTEN: numbers verbatim (a big integer or 1.10
// stays exact), every member kept. It reads back (csv-import.js) as the same
// rows: a string that would read as another value -- "42", "true", "null",
// "" -- is quoted, null is an empty cell (a one-column row of one: null); a repeated key's cell is its last
// member's (as JSON.parse keeps); items that are no object, among objects,
// fill a "value" column (an array there as its JSON). A string a spreadsheet
// would run as a formula -- = + - @ TAB CR first, and no number -- is written
// with a ' before it. (A string that is itself the JSON of an object or
// array reads back as that value: a nested value's cell is that text.)
// Pure; operates on the parsed tree.
// (compact-query csvC writes the same CSV from the compact tree.)
import { MAYBE_JSON } from './csv-import.js';
// (a CSV longer than the longest text this browser makes -- 512 MB in Chrome, 1 GB in Firefox -- refused before its rows are
// written: 60,000 rows of 10,000 columns, 1 MB of sparse JSON, ran 5 s and then said "Invalid string length", the engine's own
// words. By what it takes at least -- its header, a comma or a line end for every cell, empty or not --, then by the rows as
// written: none refused that the browser could hold)
// (asked of the engine itself: a text of n characters joined of halves, which copies nothing)
const SURE = 2 ** 27;
function holds(n) {
  let t = '', s = ','; const all = n;
  try { for (;;) { if (n % 2) t += s; n = Math.floor(n / 2); if (!n) return t.length === all; s += s; } } catch { return false; }
}
export function csvRoom(header, rows, columns) {
  let size = header.length + 2, next = SURE; // (its line end, and the BOM the page puts first)
  const check = (n) => { if (n > SURE && !holds(n)) throw new Error(`the CSV would be over ${Math.floor(n / 1048576).toLocaleString('en-US')} MB, more than this browser holds in one text: ${rows.toLocaleString('en-US')} rows of ${columns.toLocaleString('en-US')} columns, each cell with its comma, empty or not. Keep the columns you need — in jq, map({a, b}), then Replace document — and export that; Download has all of it as JSON`); };
  check(size + rows * columns);
  return {
    line(s) { size += s.length + 1; if (size > next) { check(size); next = size + 2 ** 26; } return s; },
    text(lines) { check(size); return lines.join('\n') + '\n'; },
  };
}

export function toCSV(node) {
  if (!node) return '';
  const items = node.type === 'array' ? node.children : [node];
  // (rows of no elements -- [[],[]] -- not rows: the table's "value" column, [] each; the CSV said null)
  const rowsMode = items.length > 0 && !items.some((el) => el.type === 'object') && items.some((el) => el.type === 'array' && el.children.length);
  const columns = rowsMode ? arrayColumns(items) : discoverColumns(items);
  const lines = [columns.map(csvHeader).join(',')], room = csvRoom(lines[0], items.length, columns.length);
  for (const el of items) {
    const row = rowsMode ? columns.map((_, i) => arrayCell(el, i)) : columns.map((col) => cellOut(el, col));
    lines.push(room.line(row.length === 1 && row[0] === '' ? 'null' : row.join(','))); // (one column: an empty row is a blank line, which reads as no row)
  }
  return room.text(lines);
}

// an array of arrays: as many columns as its longest row; a scalar among
// the rows is a row of one
export function arrayColumns(items) {
  let n = 1;
  for (const el of items) if (el.type === 'array' && el.children.length > n) n = el.children.length;
  return Array.from({ length: n }, (_, i) => `column ${i + 1}`);
}
function arrayCell(el, i) {
  if (el.type !== 'array') { if (i) missingCount.n++; return i === 0 ? valueCell(el) : ''; }
  const c = el.children[i];
  if (!c) missingCount.n++; // (a shorter row: read back as null, said as an object's is)
  return c ? valueCell(c) : '';
}
const valueCell = (n) => (n.type === 'object' || n.type === 'array' ? csvCell(nestedJSON(n)) : scalarCell(n));

function discoverColumns(items) {
  const cols = [];
  const seen = new Set();
  let objectItems = 0, scalars = 0;
  for (let i = 0; i < items.length; i++) {
    const el = items[i];
    if (el.type !== 'object') scalars++; // (an array among objects: "value", as its JSON)
    if (el.type === 'object') {
      objectItems++;
      const own = new Set();
      for (const c of el.children) {
        const k = c.key ?? '';
        if (own.has(k)) { if (!own.dup) { own.dup = true; dupCount.n++; } } else own.add(k); // (rows counted, not keys) // (a row's own repeated key: its last member the cell -- said; one deeper is in a cell's JSON, whole)
        if (!seen.has(k)) { seen.add(k); cols.push(k); }
      }
    }
  }
  if (!objectItems) return ['value'];
  if (scalars && !seen.has('value')) cols.push('value');
  else if (scalars) sharedCount.n += scalars; // (the objects have a "value" of their own: the items no object in it too -- 5 and {"value":5} one cell each, alike, unsaid)
  return cols;
}

// one item's cell in column col, as written in the CSV
function cellOut(item, col) {
  if (item.type !== 'object') { if (col !== 'value') missingCount.n++; return col === 'value' ? valueCell(item) : ''; } // (an item no object, among objects: its other cells read back as null, it an object)
  const c = item.children.findLast((c) => (c.key ?? '') === col);
  if (!c) { missingCount.n++; return ''; }
  const n = c.node;
  if (n.type === 'object' || n.type === 'array') return csvCell(nestedJSON(n));
  return scalarCell(n);
}

function scalarCell(n) {
  switch (n.type) {
    case 'string': return csvString(n.value);
    case 'number': return csvNumber(n.raw);
    case 'boolean': return String(n.value);
    default: return ''; // (null; a container where a scalar goes)
  }
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/; // (csv-import's)
// a column's name: "" quoted (unquoted, an empty name reads as "column N");
// one with a BOM first quoted (a BOM at the text's start is dropped on import)
// (a name that is a number -- "-5" -- is not guarded: a header is text, and a
// spreadsheet reads -5 as a number, no formula; its ' came back in the name)
// (and one "sep=..." quoted: first, unquoted, it is Excel's delimiter line --
// read back so, a header and a row were lost)
export function csvHeader(k) { return k === '' ? '""' : k.charCodeAt(0) === 0xfeff || /^sep=/i.test(k) || /^ +$/.test(k) /* (spaces alone: a one-column table's header line read as blank, its first row then the header) */ ? '"' + k.replace(/"/g, '""') + '"' : csvCell(NUMBER.test(k) ? k : defused(k)); }
// a string's cell: quoted when, unquoted, it would read back as another value
export function csvString(s) {
  if (sheetReads(s, true)) sheetCount.n++;
  if (s === '' || s === 'true' || s === 'false' || s === 'null' || NUMBER.test(s)) return '"' + s + '"';
  { const c = s.charCodeAt(0); if ((c === 123 || c === 91) && MAYBE_JSON.test(s)) { try { JSON.parse(s); jsonTextCount.n++; } catch { /* text */ } } } // (csv-import's test)
  return csvCell(defused(s));
}
// (a spreadsheet runs a cell that starts = + - @ -- or TAB or CR before
// one -- as a formula: =HYPERLINK(...) from a document. A ' first is text.)
// (these only, the characters a spreadsheet starts a formula on: a guess
// past them -- full-width ＝, a space or a line break first -- put a ' in
// values that came back with it, and our import cannot tell it from one
// written)
const FORMULA = /^[=+\-@\t\r]/;
// (-12,00 and -1.234,56, a comma for the point: a number there, no formula -- a German export's came back '-12,00)
const COMMA_NUMBER = /^-(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/;
// (counted: the export says how many -- they came back with the ', unsaid)
// (and, said as it is saved -- each read back otherwise, unsaid: a string that is JSON text, read back as
// that value; an object row missing a column's key, its empty cell read back as null)
export const defusedCount = { n: 0 }, dupCount = { n: 0 }, jsonTextCount = { n: 0 }, missingCount = { n: 0 }, sharedCount = { n: 0 };
// (and the cells a spreadsheet reads as another number, quoted or not: 007 as 7, an integer past 15 digits with zeros
// for the rest -- the file has them as written; said, so they are not lost unseen. Zeros there already -- 1700000000000000000 -- are kept)
export const sheetCount = { n: 0 }, SHEET = /^-?(?:0\d+|(?!\d{15}0+$)\d{16,})$/;
// (a text read as another thing, quoted or not: the size 3/4 as a date, the part number 12E3 as 12000 -- said nothing of. A
// full date, a time stay what they are, drawn another way: not counted)
const SHEET_TEXT = /^(?:(?:0?[1-9]|1[0-2])[/-](?:0?[1-9]|[12]\d|3[01])|(?:0?[1-9]|[12]\d|3[01])[/-](?:0?[1-9]|1[0-2])|\d+(?:\.\d+)?[eE][+-]?\d+)$/;
export const sheetReads = (s, text) => SHEET.test(s) || (text && SHEET_TEXT.test(s)); // (a table's copied cells too)
export const csvNumber = (raw) => { if (raw.length > 15 && SHEET.test(raw)) sheetCount.n++; return raw; };
const defused = (s) => (FORMULA.test(s) && !COMMA_NUMBER.test(s) ? (defusedCount.n++, "'" + s) : s);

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
    // (; and TAB too: unquoted in a header, csv-import's sniff reads them as the delimiter; | as well -- a one-column
    // export, "a|b" its header, opened again as two columns)
    if (ch === 34 || ch === 44 || ch === 10 || ch === 13 || ch === 59 || ch === 9 || ch === 124) return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}