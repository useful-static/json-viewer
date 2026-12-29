// json.place CSV/TSV import: a table read as JSON -- an array with one object
// per row, keyed by the header row. Not advertised: a .csv/.tsv file (opened,
// dropped or fetched) or a pasted table that reads as one is converted, and the
// JSON text is the document from then on.
//
// A cell keeps what it says. Unquoted: a JSON number stays a number exactly as
// written (a big integer or 1.10 is not rounded), true/false/null are those
// literals, an empty cell is null (csv.js writes null so, and "" quoted),
// anything else is a string. Quoted: always a string -- quoting marks
// text ("007" stays "007"). Either way, a cell holding a JSON object or array
// (what csv.js writes for a nested value) is that value again, as written.
// Fields follow RFC 4180 (quotes doubled inside quotes; CRLF, LF or CR rows);
// blank rows are skipped; a short row has only the keys it has; a field past
// the header, or under an empty header, is keyed "column N", and a header
// name already taken "name (N)" -- column N's (no member is lost to a
// repeated key). Pure.

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const NONE = /^(?:|n\/?a|nan|null|none|nil|unknown|tbd|[-?.]+)$/i;
const DATEISH = /^(?:\d{4}-\d{1,2}-\d{1,2}(?:[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?|\d{1,2}[./]\d{1,2}[./]\d{2,4}|\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;

// (the names to read a kind from: an address without its query and hash; a file's own, whole -- "Q#1.csv" was cut at its # -- then
// cut so, "list.csv?raw=true" as wget saves one)
export const namesOf = (name) => { const n = String(name || ''), cut = n.replace(/[?#].*$/, ''), q = n.includes('?') ? n.replace(/\?.*$/, '') : ''; return /^[a-z][\w+.-]*:\/\//i.test(n) ? [cut] : KNOWN.test(q) ? [q] : KNOWN.test(n) ? [n] : [n, cut]; };
const KNOWN = /\.(?:json|jsonc|json5|geojson|jsonl|ndjson|csv|tsv|tab|psv|ya?ml)$/i; // ("conf.yaml#old.json" is a .json; "export.csv?name=data.json", an address's query, a .csv)
// a file name's table kind: TAB for .tsv/.tab, | for .psv, true (sniff it: a
// .csv is often ;-separated) for .csv, null for none
export const csvDelimiterOfName = (name) => {
  const of = (n) => (/\.(tsv|tab)$/i.test(n) ? '\t' : /\.psv$/i.test(n) ? '|' : /\.csv$/i.test(n) ? true : null);
  return namesOf(name).reduce((d, n) => d ?? of(n), null);
};

// the delimiter of a table: the one of , ; TAB seen most in its first row
// (outside quotes), comma when none is
export function sniffDelimiter(text, pipe = false) {
  sniffTie = false; // (each call its own: a | file after a tie was said a guess)
  const n = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  // (a quote opens one at a field's start only, as readRows reads it: na"me;b;c
  // was a quote never closed -- nothing counted, one column; "" in one is a quote)
  let q = false, start = true, seen = false;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length; i++) { // (a BOM first is no field's text: \uFEFF"x;y;z",c read ; as the delimiter)
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') i++; else q = false; } continue; }
    if (ch === '"' && start) { q = true; start = false; seen = true; }
    else if (ch === '\n' || ch === '\r') { if (seen) break; continue; } // (a blank line first is no row)
    else if (ch in n) { n[ch]++; start = true; seen = true; }
    else if ((seen = true) && ch !== ' ') start = false; // (spaces after the delimiter kept it a field's start: in id; "Smith, John" the commas in quotes were counted, and , picked)
  }
  // (| only when none of the others is in it: "a|b|c" was one column)
  if (pipe && n['|'] && !n[','] && !n[';'] && !n['\t']) return '|';
  // (as many tabs as commas: a spreadsheet's paste -- "Name\tLast, First" -- was split at the comma, unsaid)
  if (n['\t'] > 0 && n['\t'] === n[','] && n['\t'] >= n[';']) { sniffTie = ',\t'; return tabTie(text); }
  const d = n['\t'] > n[','] && n['\t'] >= n[';'] ? '\t' : n[';'] > n[','] ? ';' : ',';
  // ("1,5;2,5" over "3,5;4,5", a list of measures with no header: more , than ; in it, and read {"1":3,"5;2":"5;4","5":5}, unsaid. Where
  // every field between the ; that holds a comma is one whole number with a decimal comma, in every row alike, it is ;)
  if (d === ',' && n[';'] > 0 && n[','] > n[';'] && decimalCommas(text)) { sniffTie = false; return ';'; }
  sniffTie = d === ',' && n[','] > 0 && n[','] === n[';'] ? ',;' : false; // (the two of the tie, said)
  return sniffTie ? tieBreak(text) : d;
}
// (each run of spaces read one way: with four, a cell of 4,000 spaces took a minute)
const DECIMAL_COMMA = /^\s*(?:[-+]\s*)?(?:(?:[€$£¥]|[A-Z]{3})\s*)?[-+]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+\s*(?:(?:%|‰|[€$£¥]|[A-Za-z]{1,4}\.?)\s*)?$/u;
function decimalCommas(text) {
  let rows; try { rows = readRows(text, ';', 51).filter((r) => !blankRow(r)); } catch { return false; }
  // (the last of 51 may be any: a table's all; a row by itself says it too, "1,5;2,5" alone)
  return rows.length > 0 && rows[0].length > 1 && rows.every((r) => r.length === rows[0].length && r.every((f) => f.q || !f.v.includes(',') || DECIMAL_COMMA.test(f.v)));
}
// (the one seen most in the header fits no row under it, and another fits them all: that one -- "id;Name (last, first, middle)"
// over "1;Smith" was split at its commas. Of a text that is a table by its name or its other signs only: two lines of prose or
// code with a ; in each were one by it)
function outFit(text, d) {
  const fit = (x) => { let rows; try { rows = readRows(text, x, 51); } catch { return [1, 0, 0]; } return [rows.length - 1, rows.slice(1).filter((r) => r.length === rows[0].length).length, rows.length ? rows[0].length : 0]; };
  const [rows, even] = fit(d); if (even > 0 || rows < 1) return d;
  return [',', ';', '\t'].find((x) => { if (x === d) return false; const [k, same, w] = fit(x); return w > 1 && k > 0 && same === k; }) ?? d;
}
// (as many , as ; in the first row -- "name;price,eur": the one whose rows keep the first row's count, of the next 50;
// still even, ; where a field holds a comma between digits -- 1,5 is a decimal where ; separates. Said a guess:
// x;1,5 was read {"name;price":"x;1","eur":5}, unsaid)
export let sniffTie = false;
// (tabs against commas: the one whose rows keep the first row's count, then the one that splits more
// rows; still even, the tab -- a tab is seldom in a CSV's text, a comma often in a TSV's)
function tabTie(text) {
  const read = (d) => { try { return readRows(text, d, 51); } catch { return null; } };
  const cr = read(','), tr = read('\t');
  const fit = (rows) => { if (!rows) return -1; const w = rows.length ? rows[0].length : 0; let k = 0; for (let i = 1; i < rows.length; i++) if (rows[i].length === w) k++; return k; };
  const c = fit(cr), t = fit(tr);
  if (c !== t) return t > c ? '\t' : ',';
  if (cr && tr) { const split = (rows) => rows.slice(1).filter((r) => r.length > 1).length, kc = split(cr), kt = split(tr); if (kc !== kt) return kt > kc ? '\t' : ','; }
  return '\t';
}
function tieBreak(text) {
  // (each reading once: read four times, a 50 MB line took twice as long)
  const read = (d) => { try { return readRows(text, d, 51); } catch { return null; } };
  const cr = read(','), sr = read(';');
  const fit = (rows) => { if (!rows) return -1; const w = rows.length ? rows[0].length : 0; let k = 0; for (let i = 1; i < rows.length; i++) if (rows[i].length === w) k++; return k; };
  const c = fit(cr), s = fit(sr);
  if (c !== s) return s > c ? ';' : ',';
  // (then the one that splits the rows: "id;name,amount\n1,1,000" -- by ;, one field a row; then ; where a field read
  // by it is a decimal comma whole, 12,50 or 1.234,56. "id;price,eur\n1;2,5" and "id,codes;v\n1,2;3" mirror each
  // other: no reading tells them apart, the first the more common -- said a guess. Its sign or unit about it too: €12,50,
  // 12,5 %, 12,50 EUR. Digits about a ; anywhere in a , field ruled out ;, and a date's last digit -- 2024-01-05;12,50
  // -- made Europe's files ,; a ; field digits;digits whole, the mirror's. Of 102 cases 84 so; 85 with that, but the
  // European mirrors then read , -- the more common kind of file given up for the rarer)
  if (!sr || !cr) return ',';
  const split = (rows) => rows.slice(1).filter((r) => r.length > 1).length, ks = split(sr), kc = split(cr);
  if (ks !== kc) return ks > kc ? ';' : ',';
  // ("Name, Vorname;Alter" over "Müller, Hans;44": a space and a letter after each comma, in every row, and after no ; -- a comma of the text)
  const spaced = (rows) => rows.every((r) => r.slice(1).every((f) => !f.q && /^ \p{L}/u.test(f.v)));
  if (spaced(cr) && !spaced(sr)) return ';';
  const has = (rows, re) => rows.slice(1).some((r) => r.some((f) => re.test(f.v)));
  return has(sr, DECIMAL_COMMA) ? ';' : ',';
}

// the rows of a table: arrays of { v, q } (q: the field was quoted). Throws
// for a quoted field never closed, naming its line.
export function readRows(text, delim, limit = Infinity) {
  const rows = [];
  eachRow(text, delim, (row) => rows.push(row) < limit);
  return rows;
}
// each row to onRow as it is read (a whole table's fields held at once were
// most of a big import's time, in GC); onRow returning false stops the read
// (onBlank: a blank line between rows -- held until a row follows, so those at the end are no rows)
function eachRow(text, delim, onRow, onBlank) {
  let blanks = 0;
  const row1 = (r) => { for (; blanks > 0; blanks--) if (onBlank && onBlank() === false) return false; return onRow(r); };
  const D = delim.charCodeAt(0);
  let row = [], i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = text.length;
  let fieldStart = true;
  while (i <= n) {
    if (i === n) {
      if (fieldStart && row.length) row.push({ v: '', q: false }); // (a trailing delimiter)
      if (row.length) row1(row);
      break;
    }
    const ch = text.charCodeAt(i);
    if (ch === 34 && fieldStart) {
      // a quoted field: to its closing quote ("" is a quote inside it)
      let v = '', j = i + 1;
      for (;;) {
        const k = text.indexOf('"', j);
        if (k < 0) throw new Error(`CSV: the quoted field opened on line ${lineOf(text, i)} is never closed`);
        v += text.slice(j, k);
        if (text.charCodeAt(k + 1) === 34) { v += '"'; j = k + 2; continue; }
        i = k + 1; break;
      }
      // (anything between the closing quote and the delimiter is kept)
      let e = i;
      while (e < n) { const c = text.charCodeAt(e); if (c === D || c === 10 || c === 13) break; e++; }
      if (e > i && /\S/.test(text.slice(i, e))) pastQuote++;
      row.push({ v: v + text.slice(i, e), q: true });
      i = e; fieldStart = false;
      continue;
    }
    if (ch === D) {
      if (fieldStart) row.push({ v: '', q: false });
      i++; fieldStart = true;
      continue;
    }
    if (ch === 10 || ch === 13) {
      if (fieldStart && row.length) row.push({ v: '', q: false }); // (a trailing delimiter: one more empty field)
      if (row.length) { if (!row1(row)) return; } else blanks++;
      row = []; fieldStart = true;
      i += ch === 13 && text.charCodeAt(i + 1) === 10 ? 2 : 1;
      continue;
    }
    let e = i;
    while (e < n) { const c = text.charCodeAt(e); if (c === D || c === 10 || c === 13) break; e++; }
    row.push({ v: text.slice(i, e), q: false });
    i = e; fieldStart = false;
  }
}
// (lines as the rows are read: \r\n, a lone \r, \n -- a lone-CR file said line 1 for line 4)
function lineOf(text, at) {
  let line = 1;
  for (let i = 0; i < at && i < text.length; i++) { const c = text.charCodeAt(i); if (c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10)) line++; }
  return line;
}

// (a cell that may be a JSON object or array, by how it opens: "[INFO]" tried and thrown, a cell a row, took 4 times as long)
export const MAYBE_JSON = /^(?:\[\s*(?:[[{"\-\d\]]|true|false|null)|\{\s*["}])/;
// one cell as JSON text
let pastQuote = 0; // (quoted cells with more text after their closing quote -- "x\"y", a quote written \" as MySQL and PHP do: a quote of it lost, unsaid)
let jsonCells = 0; // (cells read as JSON: said)
function cellJSON({ v, q }) {
  if (!q) {
    if (v === '') return 'null';
    if (NUMBER.test(v)) return v;
    if (v === 'true' || v === 'false' || v === 'null') return v;
  }
  const c = v.charCodeAt(0);
  if ((c === 123 || c === 91) && MAYBE_JSON.test(v)) { // { or [
    try { JSON.parse(v); jsonCells++; return v.trim(); } catch { /* text */ }
  }
  return JSON.stringify(v);
}

// table text -> { text: JSON text, rows, columns }
// (Excel's first line "sep=;": the delimiter, not the header -- it was read
// as {"sep=": "a"}, the real header a row)
const SEP_LINE = /^\uFEFF?sep=([^\p{L}\p{N}\p{Z}\s"\u{10000}-\u{10FFFF}]|\t)(?:\r\n?|\n)/iu; // (one code unit: an emoji split a surrogate pair; ¦ § · kept) // (a delimiter: "sep=x" over "xylophone" is a one-column table's header)
// (max: past that many characters of JSON, stopped where it is -- a 99.5 MB
// CSV was converted whole, 6.6 s, to be refused at 239.8 MB)
export function csvToJson(text, delim, pipe = false, max = Infinity) {
  const sep = SEP_LINE.exec(text);
  if (sep) { text = text.slice(sep[0].length); delim = sep[1]; } // (over a .tsv's tab too: the file says it itself)
  // (lines of spaces alone before the header: blank, no header -- the table was one column named "   ", the rest "column N")
  let off = sep ? 1 : 0; // (the lines taken off)
  const from = text.charCodeAt(0) === 0xfeff ? 1 : 0; let start = from;
  for (;;) {
    let j = start; while (text.charCodeAt(j) === 32) j++;
    const c = text.charCodeAt(j); if (c !== 10 && c !== 13) break;
    start = j + (c === 13 && text.charCodeAt(j + 1) === 10 ? 2 : 1); off++;
  }
  if (start > from) text = text.slice(start);
  let guessed = false;
  if (delim === undefined) { delim = sniffDelimiter(text, pipe); guessed = sniffTie; if (!guessed) delim = outFit(text, delim); }
  let keys = null, oneCol = false, rows = 0, renamed = 0, extraCols = 0, shortRows = 0, numHeader = false, dateCols = null, named = 0, blankRows = 0, blankSkipped = 0; // (named: up to the header's last named column -- "a,b," a trailing comma: rows of 2 are not short) // (short rows: keys left out, said; a header of numbers only: likely data, said)
  jsonCells = 0; pastQuote = 0;
  let spaceRows = 0; // (lines of spaces alone, in a table of 2 columns or more: blank ones, skipped -- those between rows said)
  const out = [];
  let size = 0, over = false;
  const taken = new Set();
  // (a row longer than the header: its extra column's name, made once --
  // free of the header's: "column 3,b" then 1,2,3 kept every value)
  const extra = (i) => { extraCols++; let k = `column ${i + 1}`; for (let n = 2; taken.has(k); n++) k = `column ${i + 1} (${n})`; taken.add(k); return (keys[i] = JSON.stringify(k)); };
  const emit = (row) => {
    if (row.length < named) shortRows++;
    let line = rows++ ? '},\n  {' : '[\n  {';
    for (let i = 0; i < row.length; i++) {
      line += (i ? ', ' : '') + (keys[i] ?? extra(i)) + ': ' + cellJSON(row[i]);
    }
    out.push(line); size += line.length;
    if (size + 4 > max) over = true; // (with the closing "}\n]\n": 1-4 over was refused the old way)
  };
  // (a sep= line taken off: the line of a quote never closed counted from the file's first, not the table's)
  try { eachRowOf(); } catch (err) { if (off) err.message = err.message.replace(/on line (\d+)/, (m, n) => `on line ${Number(n) + off}`); throw err; }
  function eachRowOf() {
  eachRow(text, delim, (row) => {
    if (!keys) {
      // (an empty header is "column N" -- unless quoted: "" is the key "")
      // (a repeated name is "name (N)"; a repeated "" is "column N")
      // (until free: "column 3" may be a name already, and "a (3)" too)
      keys = row.map((f, i) => {
        let k = f.v === '' && !f.q ? `column ${i + 1}` : f.v;
        if (taken.has(k)) { const base = k === '' ? 'column' : k; k = k === '' ? `column ${i + 1}` : `${k} (${i + 1})`; for (let n = 2; taken.has(k); n++) k = `${base} (${i + 1}.${n})`; }
        if (k !== f.v) renamed++;
        taken.add(k); return JSON.stringify(k);
      });
      // (or dates and times among them -- "2024-01-01,3": a data row read as the header, unsaid; a cell with a letter is a name)
      // (its dates checked against the first row's under them: a pivot's "2024-01-01,2024-01-02" over numbers is a header)
      numHeader = row.every((f) => !f.q && (NUMBER.test(f.v) || DATEISH.test(f.v)));
      if (numHeader) dateCols = row.map((f, i) => (NUMBER.test(f.v) ? -1 : i)).filter((i) => i >= 0);
      // (or a JSON object among them -- Kafka's "key⇥{…}", Lambda's log saved as a file: the first line's was a key's name, unsaid)
      if (row.some((f) => /^\s*\{\s*"[^]*\}\s*$/.test(f.v))) numHeader = 'json';
      oneCol = row.length === 1; // (by the header: a wider row later -- "Smith, John" -- named a column, and the blanks after it were skipped, those before it cells)
      for (let i = row.length - 1; i >= 0; i--) if (row[i].v !== '' || row[i].q) { named = i + 1; break; }
      return true;
    }
    if (over) return false;
    if (!oneCol && blankRow(row)) { spaceRows++; return true; }
    if (spaceRows) { blankSkipped += spaceRows; spaceRows = 0; }
    // (a row with none there -- blank, N/A -- says nothing: the next one is asked)
    if (dateCols) { const c = dateCols.filter((i) => row[i] && !NONE.test(row[i].v)); if (c.length) { if (c.some((i) => !DATEISH.test(row[i].v))) numHeader = false; dateCols = null; } }
    emit(row);
    return !over;
  }, () => {
    // (a blank line in a one-column table is its empty cell -- Excel writes it so: "a\n1\n\n2" was
    // 2 rows, the empty one gone unsaid; in a wider one it is no row, said)
    if (!keys) return true;
    if (oneCol) { blankRows++; emit([{ v: '', q: false }]); return !over; }
    blankSkipped++; return true;
  });
  }
  if (over) return { over: true, rows, size, delim };
  // (what was made of it, said: a header renamed, a column the header has
  // not, a cell of JSON text read as its value -- "2 rows, 4 columns" said none)
  const notes = { renamed, extraCols, jsonCells, shortRows, numHeader, blankRows, blankSkipped, ...(pastQuote ? { pastQuote } : null), ...(guessed ? { guessed } : null) };
  if (!rows) return { text: '[]\n', rows: 0, columns: keys ? keys.length : 0, delim, ...notes };
  out.push('}\n]\n');
  return { text: out.join(''), rows, columns: keys.length, delim, ...notes };
}

// Does a pasted text read as a table rather than JSON or YAML? Not when it
// starts like JSON; otherwise its first 20 rows must all have the same number
// of fields, at least 2, with at least 2 rows.
// text that opens as JSON does -- after any comments ("// config\n{...}",
// JSONC): no table, whatever the server called it
const WS = /\s*/y;
export function startsAsJson(text) {
  // (a loop, not a regex: two million comment lines overflowed its stack)
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    WS.lastIndex = i; WS.exec(text); i = WS.lastIndex; // (a char at a time: 50 MB of spaces took 1.4 s)
    if (text.startsWith('//', i)) { const e = text.indexOf('\n', i); if (e < 0) return false; i = e + 1; }
    else if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); if (e < 0) return false; i = e + 2; }
    else return text[i] === '{' || text[i] === '[';
  }
}
// (a table's text from its first row on: a byte order mark, blank lines and spaces off, not a tab -- a pivot's empty corner,
// "\tQ1\tQ2" over "North\t1\t2", was trimmed to a header one short, and no table)
function fromFirstRow(text) {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  WS.lastIndex = i; WS.exec(text); const end = WS.lastIndex;
  i = Math.max(i, text.lastIndexOf('\n', end - 1) + 1, text.lastIndexOf('\r', end - 1) + 1);
  while (i < end && text.charCodeAt(i) !== 9) i++;
  return text.slice(i);
}
// (rows alike, 2 or more of 2 fields or more, with something in two columns at least: "1,\n2,\n3," is a list with its commas,
// "let a = 1;\nlet b = 2;" code, "\tone\n\ttwo" lines indented)
function evenRows(rows) {
  return rows.length >= 2 && rows[0].length >= 2 && rows.every((r) => r.length === rows[0].length) && twoFilled(rows);
}
function twoFilled(rows) {
  let one = -1;
  for (const r of rows) for (let i = 0; i < r.length; i++) if (r[i].v.trim() !== '' || r[i].q) { if (one < 0) one = i; else if (one !== i) return true; }
  return false;
}
// (rows alike that are no table: a .env's lists, "HOSTS=a,b" over "PORTS=1,2"; two lines of prose with a comma each, "We
// met on Monday, and it was fine." over another -- a space after every comma, no quoted cell, the first line ending as a
// sentence in two words or more, each part after a comma in a small letter ("City, Avg. temp. max." is a header): "Nr, Bez." is a header, and so is a survey's question, or one over two answers)
// (or the last part four words or more, "Dear Ann, I hope you are well." -- three, where the second line ends so too: names, German nouns and "I" begin with a capital)
// (only over a second line with no number of its own: "Nr, Preis in EUR inkl. MwSt." over "1, 20" is a table -- "Dear Ann, I will be there at noon." over "Thanks, Bob" is none)
// (and its second line begins with two words or more, or one of the two is a letter's own: "Name, Place of birth approx." over "Ann, Oslo" is a table)
const GREETING = /^\s*(?:dear|hi|hello|hey|greetings|to whom|good (?:morning|afternoon|evening)|liebe[rs]?|hallo|moin|servus|guten (?:tag|morgen|abend)|sehr geehrte[rs]?|cher|ch\u00e8re|bonjour|salut|coucou|hola|buen[oa]s (?:d\u00edas|tardes|noches)|querid[oa]|estimad[oa]|ciao|buongiorno|buonasera|car[oa]|ol\u00e1|bo[am] (?:dia|tarde|noite)|(?:beste|dag|oi)(?=\s+\S)|hoi|hej|k\u00e4ra)(?![\p{L}\d])/iu;
const SIGN_OFF = /^\s*(?:thanks|thank you|many thanks|thx|regards|best|cheers|yours|sincerely|respectfully|warmly|love|see you|bye|(?:viele|liebe|beste|sch\u00f6ne) gr\u00fc\u00dfe|gru\u00df|lg|danke|tsch\u00fcss|merci|cordialement|amicalement|bises|saludos|gracias|atentamente|besos|grazie|saluti|baci|obrigad[oa]|abra\u00e7os|beijos|groeten|groetjes|bedankt|h\u00e4lsningar|tack)(?![\p{L}\d])/iu;
// (two words or more, then a sentence's end: /\S\s+\S.*[.!\u2026\u3002]\s*$/, read from its end -- the pattern read the rest of the line from
// every word of it: 100 KB of prose on one line took 5 s)
function endsSentence(v) {
  const e = v.trimEnd(), n = e.length - 1, f = e.search(/\S/);
  if (n < 0 || !'.!\u2026\u3002'.includes(e[n])) return false;
  for (let j = n - 1; j > f; j--) { if (/[\n\r\u2028\u2029]/.test(e[j])) return false; if (/\s/.test(e[j - 1]) && /\S/.test(e[j])) return true; }
  return false;
}
// (a level in capitals, a logger's or a thread's name before it or not; or one in any letters with its brackets or its colon: [error], <info>, warn:)
const LOG_DAY = '^\\[?\\d{4}[-/]\\d\\d[-/]\\d\\d[ T]\\d\\d:\\d\\d:\\d\\d', LOG_LEVELS = '(?:TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|CRITICAL|FATAL|SEVERE|FINE|VERBOSE)';
const LOG_START = `${LOG_DAY}(?:[.,]\\d+)?(?:Z|[ ]?[+-]\\d\\d:?\\d\\d)?\\]?[ ]+(?:[[(]?[\\w.$:/-]+[\\])]?[ ]+)?`;
const LOG_CAPS = new RegExp(`${LOG_START}${LOG_LEVELS}[ ]+\\S`);
const LOG_TIMED = new RegExp(`${LOG_DAY}$`), LOG_NAMED = new RegExp(`^\\d{3}(?:Z|[ ]?[+-]\\d\\d:?\\d\\d)?\\]?\\s+(?:[\\w.$:-]+\\s+)?\\[?${LOG_LEVELS}\\b`); // (its time cut at the comma before the milliseconds)
const LOG_SYS = /^[A-Z][a-z]{2}[ ]{1,2}\d{1,2}[ ]\d\d:\d\d:\d\d[ ]\S+[ ][\w./-]+(?:\[\d+\])?:[ ]/; // (syslog's and journalctl's "Dec 28 10:00:00 host app[42]: start, now": no YAML by yaml.js LOG_TIME, it was a table then)
const LOG_MARKED = new RegExp(`${LOG_START}(?:[[<(]LEVEL[\\]>)]:?|LEVEL:)[ ]+\\S`.replaceAll('LEVEL', '(?:trace|debug|info|notice|warn|warning|err|error|crit|critical|fatal)'), 'i');
function noTable(rows, delim) {
  if (rows.every((r) => !r[0].q && /^\s*(?:export\s+)?[A-Za-z_][\w.]*=/.test(r[0].v))) return true;
  const h = rows[0];
  if (/^\s*(?:async\s+)?(?:def\s+\w+\(|class\s+\w+\().*:\s*$/.test(h.map((f) => f.v).join(delim))) return true; // (Python's "def f(a, b):" over "return g(a, b)")
  // (SQL's and JavaScript's statements, "INSERT INTO t (a, b) VALUES (1, 2);", "const a = 1, b = 2;": a word of theirs first and a ; last, in
  // the first two rows. A log whose time has a comma before its milliseconds, "10:00:00,123 INFO started": two columns of every line)
  const line = (r) => r.map((f) => f.v).join(delim);
  if (rows.slice(0, 2).every((r) => /^\s*(?:(?:insert\s+into|select|update|delete\s+from|create|alter|drop)\s|(?:const|let|var|return|import)\s)/i.test(r[0].v) && /;\s*$/.test(line(r)) && (delim === ',' || /[=(*'"`]|\b(?:from|into|table|set|view|index)\b/i.test(line(r))))) return true; // (split at its ; or tabs, "Import ID;Name;" over "Import 1;Ann;" is a table with an empty last column)
  // (a level, a bracket or a dash after the milliseconds: "2024-01-05 10:00:00,250 EUR" and ",123 Main St" are cells)
  // (or a logger's or a thread's name, then the level in capitals: Python's "%(asctime)s %(name)s %(levelname)s")
  if (delim === ',' && rows.every((r) => LOG_TIMED.test(r[0].v) && !r[1].q && (LOG_NAMED.test(r[1].v) || /^\d{3}\]?\s+(?:[[(<]|-\s|(?:trace|debug|info|notice|warn(?:ing)?|err(?:or)?|crit(?:ical)?|fatal|severe)\b)/i.test(r[1].v)))) return true;
  // (docker compose's "web-1  | {…}" saved to a file: its JSON is what is meant, not columns cut at its commas)
  if (rows.every((r) => /^\s*[A-Za-z][\w.-]*[-_]\d+\s+\|\s*(?:\{\s*[\"'}]|\[\s*(?:[\"{[\]]|-?\d))/.test(line(r)))) return true;
  // (a log's lines with a comma in each one's words, "2024-01-05 10:00:00 INFO start, now": in the first cell a time, a level, a word after it;
  // a space and a letter after a comma. "10:00:00,ERROR,disk", "10:00:00 Oslo;5" and "10:00:00 ERROR disk,5" are tables)
  if (delim !== '\t' && rows.every((r) => !r[0].q && (LOG_SYS.test(r[0].v) || ((LOG_CAPS.test(r[0].v) || LOG_MARKED.test(r[0].v)) && r.some((f, i) => i && !f.q && /^\s+\S*\p{L}/u.test(f.v)))))) return true;
  // (JSON behind words in every row, cut at its own commas: `2026-12-28T10:00:00Z {"level":"info","n":1}`, `INFO:root:{'a': 1, 'b': 2}` -- its
  // brace opened in the first cell and not closed there, and closed at the row's end. `Ann {"a":1},{"b":2}` is a table)
  if (rows.every((r) => { const c = r[0].v; return !r[0].q && /^\s*[^\s{][^{]*\{\s*["'][^"'{}]*["']\s*:/.test(c) && c.split('{').length > c.split('}').length && /[}\]]\s*$/.test(r[r.length - 1].v); })) return true;
  // (calls, one a line -- "plot(x, y)", `printf("%d, %d", a, b);`, `@app.get("/a", tags=["x"])`: a name and its ( in every row's first cell, closed in a later one)
  if (delim !== '\t' && rows.every((r) => !r[0].q && /^[^"'(]*[\w$\]]\([^()]*$/.test(r[0].v) && r.some((f, i) => i && f.v.includes(')')))) return true;
  const prose = () => (/\S\s+\S/.test(rows[1][0].v) || GREETING.test(h[0].v) || SIGN_OFF.test(rows[1][0].v)) && !rows[1].some((f) => /^\s*[-+]?\d[\d.,%]*\s*$/.test(f.v)) && h[h.length - 1].v.trim().split(/\s+/).length > (/[.!\u2026\u3002]\s*$/.test(rows[1][rows[1].length - 1].v) ? 2 : 3);
  return delim === ',' && rows.length === 2 && (h.every((f, i) => !i || /^\s+\p{Ll}/u.test(f.v)) || prose()) && rows.every((r) => r.every((f, i) => !f.q && (!i || /^\s/.test(f.v)))) && endsSentence(h[h.length - 1].v);
}
// (month names, short and whole, as the browser's own locale data has them -- a list by hand had "okt", not "Oktober"; not those
// that are an English word too: "Set 1 10:00:00" is a header)
// (and those in small letters, as logs write them -- "Set 1 10:00:00 Heat A" is a header -- by a day and a time with a message after it, its comma before a space: "set 25 12:00:00 host started, ok")
const ALSO_WORDS = new Set(['set', 'out', 'gen', 'mag', 'led', 'pro']);
let monthNames = null;
function isMonth(w) {
  if (!monthNames) {
    monthNames = new Set();
    for (const l of ['en', 'de', 'fr', 'es', 'it', 'nl', 'pt', 'pl', 'cs', 'tr', 'fi', 'sv', 'da', 'nb', 'ro']) for (const month of ['short', 'long']) for (const o of [{ month }, { month, day: 'numeric' }]) {
      try { const f = new Intl.DateTimeFormat(l, { ...o, timeZone: 'UTC' }); for (let i = 0; i < 12; i++) monthNames.add(f.formatToParts(Date.UTC(2026, i, 15)).find((p) => p.type === 'month').value.toLowerCase().replace(/\.$/, '')); } catch { /* (a locale it has not) */ }
    }
    for (const w of ['mrz', 'fevr', 'aout']) monthNames.add(w);
    for (const w of ALSO_WORDS) monthNames.delete(w);
  }
  return monthNames.has(w.toLowerCase());
}
// Not a table by looksLikeCsv, but like one: its rows uneven, a space before a quote, a quote never
// closed -- for a word only, never to read it so (prose with commas would be a table)
export function looksLikeCsvLoosely(text) {
  const s = fromFirstRow(text);
  if (!s || s[0] === '"' || startsAsJson(s) || looksLikeCsv(text)) return false;
  // (its first line a header, not code or a log line: an = or a { outside its quoted cells, a call -- word( --, a ; at its
  // end, or a date and a time first -- "const a = [1, 2];" and "2024-01-01 12:00:00,123 INFO …" were said tables;
  // "price (USD)", "2024,2025", "temp [C]" are headers)
  const head = s.slice(0, Math.min(4096, (s.search(/[\r\n]/) + 1 || s.length + 1) - 1)), bare = head.replace(/"(?:[^"]|"")*"/g, '""');
  if (/[={}]|[A-Za-z_$]\(|;\s*$/.test(bare) || /^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(head)) return false; // ("Data[0]", "temp[C]": flattened columns, headers)
  // (nor code, a list or a log's line: "if (a, b):", "- one, two", "1. First, second", "Jan 01 12:00:00 host …", "127.0.0.1 - - […")
  // (a keyword then a space or ( -- "case,status" is a header; a syslog line's month, day and time, not a time anywhere --
  // "Shift A, 09:00:00" is a header too)
  // (spaces between, not tabs -- a TSV's "1\t12:00:00\tstart" is a table; a month's word in any of isMonth's languages by its
  // day, "Okt 25", "25 Okt", read as "jan" -- any word was, "Race 1"; a "| " after the time, a log's;
  // a log's message after the time, a word then a space -- not "09:00:00 AM,Open", a cell)
  // (a log line's start: a time first, or after a date, a month and day, or a "name |" prefix -- "12:00:00 INFO start, a",
  // "dec 25 12:00:00 host", "12-25 12:00:00.123  1234", "web_1  | 12:00:00" -- not a header's word before it, "Start
  // 09:00:00 ,End"; a syslog tag after its host, "host sshd[42]:" -- not "ref[12]: total"; Python's "case "a", "b":")
  if (/^\s*(?:(?:if|for|while|elif|switch|def)\b[^,;\t]*[:{]\s*$|case\b.*:\s*$|(?:if|for|while|switch|return)\s*\(|[-*+]\s|\d+[.)]\s)/.test(head) || /^[ ]*(?:<\d+>[ ]*)?(?:(?:\d{1,4}[-/.]\d{1,2}(?:[-/.]\d{1,4})?|\d{1,4}|(?:mon|tue|wed|thu|fri|sat|sun)(?:[a-z]*day)?,?|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)|(?:info|warn|warning|error|err|debug|trace|fatal|notice|crit|critical)\b:?|[IWEF]\d{4}|[\w.-]+[ ]+\|)[ ]+){0,4}T?\d\d:\d\d:\d\d(?:[.,]\d+)?(?:[ ]*\||[ ]+[^,;\t|\s]+)(?:[ ]|[,;][ ])/i.test(head.slice(0, 200).replace(/(\p{L}{3,12})\.?(?=[ ]+\d{1,2}[ ])|(?<=\d\.?[ ])(\p{L}{3,12})\.?(?=[ ]+(?:\d{4}[ ]|\d\d:))/gu, (m, a, b, at, all) => (isMonth(a || b) || (ALSO_WORDS.has(m) && /^[ ]+\d{1,2}[ ]+\d\d:\d\d:\d\d[ ]+[^,;\t|\s]+[ ](?![^,]*,\S)/.test(all.slice(at + m.length))) ? 'jan' : m))) || /^\S+\s+[\w.-]+\[\d+\]:\s/.test(head) || /^\d{1,3}(?:\.\d{1,3}){3}\s/.test(head)) return false;
  const delim = sniffDelimiter(s, false);
  let rows; try { rows = readRows(s, delim, 20); } catch { return /^[^\n,;\t]*[,;\t]/.test(s); } // (a quote never closed, after a header with a delimiter)
  if (rows.length < 2 || rows[0].length < 2 || !twoFilled(rows)) return false;
  if (noTable(rows, delim)) return false;
  if (/[,;\t] +"/.test(s.slice(0, 4096)) && rows.every((r) => r.length >= 2)) return true; // (John, "New York, NY": a space before its quote)
  return rows.slice(1).filter((r) => r.length === rows[0].length).length * 2 >= rows.length - 1 && rows.filter((r) => r.length >= 2).length === rows.length;
}
// (the 2 characters after the quoted cell a text starts with; a loop: the pattern ran out of stack on an 8 MB string, and nothing opened)
function afterQuoted(s) {
  for (let j = 1; ;) { const k = s.indexOf('"', j); if (k < 0) return ''; if (s.charCodeAt(k + 1) !== 34) return s.slice(k + 1, k + 3); j = k + 2; }
}
// (a line of spaces: a table copied from a terminal or a page ends in one -- "no table", or a row {"id": "  "})
const blankRow = (r) => r.length === 1 && !r[0].q && !/[^ ]/.test(r[0].v);
export const looksLikeCsv = (text, pipe = false) => !!csvShape(text, pipe);
// (asked twice of one text, by sniffYaml and then by who asked that: the answer kept until this turn ends, the text with it)
let lastShape = null;
export function csvShape(text, pipe = false) {
  if (lastShape && lastShape.pipe === pipe && lastShape.text === text) return lastShape.shape;
  const shape = shapeOf(text, pipe);
  if (text.length > 4096) { if (!lastShape) queueMicrotask(() => { lastShape = null; }); lastShape = { text, pipe, shape }; }
  return shape;
}
// (its delimiter and first 20 rows; true for one that says sep= itself; false)
function shapeOf(text, pipe) {
  // (an Excel sep= line: a table, read past it -- a 3-column one was not one)
  if (SEP_LINE.test(text)) return true;
  const s = fromFirstRow(text);
  // (nor a comment: "// config\n{...}" -- JSONC -- read as a table of it)
  // (comments, then JSON: "// config\n{...}" -- JSONC; "//host/share,1" is a table)
  // (a quoted cell then a delimiter -- pandas QUOTE_ALL, R's write.csv -- a table; a JSON string alone, not)
  if (!s || (s[0] === '"' && !/^[,;\t](?:"|[^\s,;])/.test(afterQuoted(s))) || startsAsJson(s)) return false;
  let delim = sniffDelimiter(s, pipe); // (| in an opened file: a .txt, a .psv, a URL -- not a paste)
  // ("id;name;address (street, city, zip)": the commas of a note in brackets, two rows or more split by the ; as it is. Any
  // text whose rows another delimiter fits was prose and code too)
  if (!sniffTie) { const d = outFit(s, delim), end = s.search(/[\r\n]/), bare = s.slice(0, end < 0 ? 0 : Math.min(end, 4096)).replace(/\s\([^()]*\)/g, ''); if (d !== delim && !bare.includes(delim)) { const top = readRows(s, d, 3); if (top.length > 2 && (top[0].length > 2 || !top.some((r) => (r[1] && r[1].v ? /^(?:\s|\/[/*]|--|#)/.test(r[1].v) : d !== '\t')))) delim = d; } } // ("foo (a, b); // one" is code: a space, a comment or nothing after its ; -- "name;address (street, city)" a table's two columns, and a spreadsheet's cells by tabs)
  let rows;
  try { rows = readRows(s, delim, 20); } catch { return false; }
  rows = rows.filter((r) => !blankRow(r));
  return evenRows(rows) && !noTable(rows, delim) && { delim, rows };
}
// JSON's or Python's values one line after another, no table: a ":", a "{" or a "[" in the first line ("a: 1, b: 2," is an
// object's inside), or its first two lines each a tuple with a comma after it, or values -- quoted, numbers, None -- with one
// after the last. ("id,name,city," is a table's: Excel's, made one flat list by Repair, its rows gone; so is a quoted head over plain words)
// (the second line may be a list or an object too; one longer than what is looked at: by its first value)
const VALUES = /^(?:[ \t]*\([^\r\n]*\)[ \t]*,|(?:[ \t]*(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|[+-]?(?:\.?\d[\d.eE+-]*|Infinity|inf)|NaN|nan|None|True|False|null|true|false)[ \t]*,)+)[ \t]*(?:(?:#|\/\/).*)?$/;
export function valuesByLine(text) {
  const lines = text.slice(0, 8192).split(/[\r\n]+/).filter((l) => l.trim()), two = lines[1] || '', cut = lines.length === 2 && text.length > 8192;
  return lines.length > 0 && (/[:{[]/.test(lines[0]) || (VALUES.test(lines[0]) && (lines.length === 1 || /^[ \t]*[[{]/.test(two) || (cut && /^[ \t]*\(/.test(two)) || VALUES.test(cut ? two.slice(0, two.indexOf(',') + 1) : two))));
}
