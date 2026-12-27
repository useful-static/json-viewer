import { test } from 'node:test';
import assert from 'node:assert/strict';
import { csvToJson, readRows, sniffDelimiter, looksLikeCsv, looksLikeCsvLoosely, csvDelimiterOfName } from '../js/csv-import.js';
import { toCSV } from '../js/csv.js';
import { parse } from '../js/json-parse.js';

const rowsOf = (text, d = ',') => readRows(text, d).map((r) => r.map((f) => f.v));

test('csvToJson: a blank line in a one-column table is its empty cell, in a wider one skipped and said', () => {
  let r = csvToJson('a\n1\n\n2\n\n');
  assert.deepEqual(JSON.parse(r.text), [{ a: 1 }, { a: null }, { a: 2 }]); assert.equal(r.blankRows, 1);
  r = csvToJson('name\nSmith, John\n\nAnn\n'); // (one column by its header, a wider row before the blank)
  assert.equal(r.blankRows, 1); assert.equal(r.rows, 3);
  r = csvToJson('a,b\n1,2\n\n3,4\n');
  assert.equal(r.rows, 2); assert.equal(r.blankSkipped, 1);
  r = csvToJson('a\n"x\n\ny"\n'); assert.equal(r.rows, 1); assert.equal(r.blankRows, 0); // (in a quoted cell: its text)
  assert.throws(() => csvToJson('sep=;\na;b\n1;"x\n'), /line 3/);
});

test('sniffDelimiter: as many tabs as commas -- a spreadsheet paste -- tabs, said a guess', () => {
  const r = csvToJson('Name\tLast, First\nx\ty, z\n');
  assert.equal(r.delim, '\t'); assert.equal(r.guessed, ',\t');
  assert.deepEqual(JSON.parse(r.text), [{ Name: 'x', 'Last, First': 'y, z' }]);
  assert.equal(csvToJson('a;b,c\n1;2,5\n').guessed, ',;');
});

test('looksLikeCsvLoosely: an uneven table pasted, not code, logs or prose', () => {
  for (const t of ['a,b,c\n1,2\n3,4,5', 'name, city\nJohn, "New York, NY"', 'a,b\n1,"x', 'item,price (USD),qty\n1,2\n3,4,5', '2024,2025,2026\n1,2\n3,4,5']) assert.equal(looksLikeCsvLoosely(t), true, t);
  for (const t of ['const a = [1, 2, 3];\nfoo(a, b);\nbar(c, "d");', '2024-01-01 12:00:00,123 INFO started, pid 42\n2024-01-01 12:00:01,456 WARN slow, 3s', 'Hello there, friend.\nThis is prose.', '{"a":1,}', '[1,2,']) assert.equal(looksLikeCsvLoosely(t), false, t);
});

test('readRows: RFC 4180 fields, any line ending, blank rows skipped', () => {
  assert.deepEqual(rowsOf('a,b\r\n1,2\n\n3,4\r5,6'), [['a', 'b'], ['1', '2'], ['3', '4'], ['5', '6']]);
  assert.deepEqual(rowsOf('"x, ""y""",z\n"multi\nline",\n'), [['x, "y"', 'z'], ['multi\nline', '']]);
  assert.deepEqual(rowsOf(',a,\n'), [['', 'a', '']]);
  assert.deepEqual(rowsOf('a,b,'), [['a', 'b', '']]);
  assert.deepEqual(rowsOf('﻿a,b\n1,2'), [['a', 'b'], ['1', '2']]);
  assert.throws(() => readRows('a,b\n1,"open\n2,3', ','), /CSV: the quoted field opened on line 2 is never closed/);
});

test('csvToJson: header keys, cells typed by what they say', () => {
  const t = 'id,name,big,f,ok,none,zip,quoted,nested,empty\n'
    + '1,Ann,9001111111140993123,1.10,true,null,007,"42","{""a"":[1,2]}",\n';
  const { text, rows, columns } = csvToJson(t);
  assert.equal(rows, 1); assert.equal(columns, 10);
  assert.equal(text, '[\n  {"id": 1, "name": "Ann", "big": 9001111111140993123, "f": 1.10, "ok": true, "none": null, "zip": "007", "quoted": "42", "nested": {"a":[1,2]}, "empty": null}\n]\n'); // (an empty cell: null -- csv.js writes "" quoted)
  assert.equal(parse(text).ok, true);
});

test('csvToJson: short rows, extra fields, empty headers, no rows', () => {
  assert.equal(csvToJson('a,,c\n1\n1,2,3,4\n').text, '[\n  {"a": 1},\n  {"a": 1, "column 2": 2, "c": 3, "column 4": 4}\n]\n');
  assert.equal(csvToJson('a,b\n').text, '[]\n');
  assert.equal(csvToJson('').text, '[]\n');
  assert.equal(csvToJson('k\n"[1,"\n').text, '[\n  {"k": "[1,"}\n]\n'); // (not JSON: text)
});

test('delimiters: sniffed from the first row, or the file name', () => {
  assert.equal(sniffDelimiter('a;b;c\n1;2;3'), ';');
  assert.equal(sniffDelimiter('a\tb,c\td'), '\t');
  assert.equal(sniffDelimiter('"x;y;z",b'), ',');
  assert.equal(sniffDelimiter('one'), ',');
  assert.equal(csvToJson('a;b\n1,5;x').text, '[\n  {"a": "1,5", "b": "x"}\n]\n');
  assert.equal(csvDelimiterOfName('t.TSV'), '\t');
  assert.equal(csvDelimiterOfName('https://x/y.csv?z=1'), true);
  assert.equal(csvDelimiterOfName('t.json'), null);
});

test('looksLikeCsv: a pasted table, not JSON, YAML or prose', () => {
  assert.equal(looksLikeCsv('name\tage\nbob\t3\n'), true);
  assert.equal(looksLikeCsv('a,b\n1,2\n3,4'), true);
  assert.equal(looksLikeCsv('[1,2]\n'), false);
  assert.equal(looksLikeCsv('{"a":1,\n"b":2}'), false);
  assert.equal(looksLikeCsv('a,b\n1,2,3'), false);
  assert.equal(looksLikeCsv('a: 1\nb: 2'), false);
  assert.equal(looksLikeCsv('just one line, with a comma'), false);
  assert.equal(looksLikeCsv('a,"b\n'), false);
});

test('our CSV export reads back as the same rows', () => {
  const doc = '[{"id": 1, "name": "a, \\"q\\"", "tags": ["x", {"y": 2}], "ok": false, "big": 12345678901234567890},'
    + ' {"id": 2, "name": "line\\nbreak", "tags": [], "ok": true, "big": -1.5e3}]';
  const back = csvToJson(toCSV(parse(doc).root)).text;
  assert.deepEqual(JSON.parse(back), JSON.parse(doc));
  assert.match(back, /12345678901234567890/);
});

test('our CSV export reads back as the same values: strings that read as others, null, repeated keys, mixed items', async () => {
  const { parseCompact } = await import('../js/json-compact.js');
  const { csvC } = await import('../js/compact-query.js');
  const docs = [
    '[{"zip": "42", "flag": "true", "n": null, "s": "null", "e": "", "neg": "-1.5e3", "x": "042"}]',
    '[{"a": 1, "a": 2, "b": "x"}]',
    '[{"a": 1}, 5, "x", null, {"a": 2}]',
  ];
  const want = [JSON.parse(docs[0]), [{ a: 2, b: 'x' }], [{ a: 1, value: null }, { a: null, value: 5 }, { a: null, value: 'x' }, { a: null, value: null }, { a: 2, value: null }]];
  docs.forEach((d, i) => {
    const out = toCSV(parse(d).root);
    assert.equal(csvC(parseCompact(d), 0), out, 'csvC = toCSV');
    assert.deepEqual(JSON.parse(csvToJson(out).text), want[i], d);
  });
});

test('csvToJson: a header name repeated keeps both columns', () => {
  assert.deepEqual(JSON.parse(csvToJson('a,a,b\n1,2,3\n').text), [{ a: 1, 'a (2)': 2, b: 3 }]);
});

test('CSV round trip keeps null rows, a "" column, and both writers agree past the column sample', async () => {
  const { parseCompact } = await import('../js/json-compact.js');
  const { csvC } = await import('../js/compact-query.js');
  const cases = [
    ['[null, 1]', [{ value: null }, { value: 1 }]],
    ['[{"a": null}]', [{ a: null }]],
    ['[{"": 1}, {"": 2}]', [{ '': 1 }, { '': 2 }]],
    ['[{"": 1, "b": 2}]', [{ '': 1, b: 2 }]],
  ];
  for (const [d, want] of cases) {
    const out = toCSV(parse(d).root);
    assert.equal(csvC(parseCompact(d), 0), out, d);
    assert.deepEqual(JSON.parse(csvToJson(out).text), want, d);
  }
  const past = JSON.stringify([...Array.from({ length: 1000 }, (_, i) => i), { value: 'X' }]);
  assert.equal(csvC(parseCompact(past), 0), toCSV(parse(past).root));
  assert.match(toCSV(parse(past).root), /\nX\n$/);
});

test('csvToJson: a quoted "" header is the key ""; a second one is "column N"', () => {
  assert.deepEqual(JSON.parse(csvToJson('"","a"\n1,2\n').text), [{ '': 1, a: 2 }]);
  assert.deepEqual(JSON.parse(csvToJson('"",""\n1,2\n').text), [{ '': 1, 'column 2': 2 }]);
});

test('csvToJson: a made-up header name never takes one already used', () => {
  const keys = (t) => Object.keys(JSON.parse(csvToJson(t).text)[0]);
  for (const t of ['"","column 3",""\n1,2,3\n', '"a (3)",a,a\n1,2,3\n', 'a,a,a\n1,2,3\n']) assert.equal(new Set(keys(t)).size, 3, t);
});

test('CSV export: a column named by spaces alone is quoted', async () => {
  const { csvHeader } = await import('../js/csv.js');
  assert.deepEqual([' ', '  ', '', 'a b'].map(csvHeader), ['" "', '"  "', '""', 'a b']);
});

test('CSV export: a negative number with a decimal comma is no formula', async () => {
  const { csvString } = await import('../js/csv.js');
  assert.deepEqual(['-12,00', '-1.234,56', '-1+1,5', '-12.34,5', '=1'].map(csvString), ['"-12,00"', '"-1.234,56"', '"\'-1+1,5"', '"\'-12.34,5"', "'=1"]);
});

test('CSV export: arrays of arrays as rows; every column; formulas defused; ; quoted; the BOM key kept', async () => {
  const { parseCompact } = await import('../js/json-compact.js');
  const { csvC } = await import('../js/compact-query.js');
  const both = (j) => { const a = toCSV(parse(j).root); assert.equal(csvC(parseCompact(j), 0), a, j); return a; };
  const back = (j) => JSON.parse(csvToJson(both(j)).text);
  assert.deepEqual(back('[[1,2],[3,4]]'), [{ 'column 1': 1, 'column 2': 2 }, { 'column 1': 3, 'column 2': 4 }]);
  assert.deepEqual(back('[{"a":1},[5,6]]'), [{ a: 1, value: null }, { a: null, value: [5, 6] }]);
  assert.equal(both(JSON.stringify([{ n: '=HYPERLINK(1)', m: '+1', at: '@S', neg: '-5', ok: 'a=b' }])).split('\n')[1], "'=HYPERLINK(1),'+1,'@S,\"-5\",a=b");
  assert.deepEqual(back('[{"a;b;c":1,"d":2}]'), [{ 'a;b;c': 1, d: 2 }]);
  assert.deepEqual(back('[{"\\ufeffk":1}]'), [{ '\ufeffk': 1 }]);
  const late = JSON.stringify([...Array(1001).fill({ a: 1 }), { a: 1, late: 'kept' }]);
  assert.equal(back(late).at(-1).late, 'kept');
});

test('CSV import: a row longer than the header names its extra columns apart from the header', () => {
  assert.deepEqual(JSON.parse(csvToJson('column 3,b\n1,2,3\n4,5,6\n').text), [{ 'column 3': 1, b: 2, 'column 3 (2)': 3 }, { 'column 3': 4, b: 5, 'column 3 (2)': 6 }]);
});

// (a survey's question header and sentence answers are a table -- a rule for prose read them as text)
test('looksLikeCsv: a survey with a question header and sentence answers is a table', () => {
  assert.equal(looksLikeCsv('Timestamp,Name,What did you think of the event?\n2026-12-01 10:00,Bob,It was great.\n2026-12-01 11:00,Ann,Too long.\n'), true);
  assert.equal(looksLikeCsv('name, What did you think?\nBob, Nice day.\nAnn, Too long.\n'), true);
  assert.equal(looksLikeCsv('1,The cat sat.\n2,The dog ran.\n'), true);
});

// (what the conversion guessed, said: a header of numbers, short rows)
test('csvToJson: a numbers-only header and short rows are reported', () => {
  const a = csvToJson('1,2,3\n4,5,6\n', ',');
  assert.equal(a.numHeader, true);
  const b = csvToJson('a,b,c\n1,2\n3,4,5\n', ',');
  assert.equal(b.numHeader, false); assert.equal(b.shortRows, 1);
  assert.equal(csvToJson('"1",2\n3,4\n', ',').numHeader, false); /* (quoted: a name) */
});

test('looksLikeCsvLoosely: a log line with a time before any delimiter, or a syslog tag, is no table', () => {
  const rg = (h) => h + '\n1,2\n3,4,5';
  for (const h of ['12:00:00 INFO start, a', '12-25 12:00:00.123  1234 1234 I tag: a, b', '12:00:00.123 [main] INFO x, y', 'host sshd[1234]: Accepted, key',
    'web_1  | 12:00:00 start, a', '2026/12/25 12:00:00 start, a', 'dec 25 12:00:00 host a, b']) assert.equal(looksLikeCsvLoosely(rg(h)), false, h);
  for (const h of ['case,status,owner', 'case id,status', 'Shift A, 09:00:00, 17:00:00', 'Data[0],Data[1],x', 'temp[C],time[s],x']) assert.equal(looksLikeCsvLoosely(rg(h)), true, h);
});
test('toCSV: items no object written in the objects\' own "value" column are counted', async () => {
  const { sharedCount } = await import('../js/csv.js');
  sharedCount.n = 0; assert.equal(toCSV(parse('[{"value":5},5,{"value":"5"},"5"]').root), 'value\n5\n5\n"5"\n"5"\n'); assert.equal(sharedCount.n, 2);
  sharedCount.n = 0; toCSV(parse('[{"a":1},5]').root); assert.equal(sharedCount.n, 0);
});

test('looksLikeCsvLoosely: a time inside a header cell, a [n]: in a header, keep the hint; Python case refused', () => {
  const rg = (h) => h + '\n1,2\n3,4,5';
  for (const h of ['Start 09:00:00 ,End,Room', 'Time (12:00:00 local),Value', 'Elapsed 00:00:01 s,Count', 'ref[12]: total,qty', 'arr[0]:x,arr[1]:y', 'name,score[1]:']) assert.equal(looksLikeCsvLoosely(rg(h)), true, h);
  for (const h of ['Jan 01 12:00:00 host sshd[42]: a, b', '2024-01-01 12:00:00,123 INFO started, pid 42', '25/12/2026 12:00:00 x, y']) assert.equal(looksLikeCsvLoosely(rg(h)), false, h);
  assert.equal(looksLikeCsvLoosely('case "a", "b":\n    x, y = 1, 2\n    z = 3, 4, 5'), false);
});

test('looksLikeCsvLoosely: a level, a host prefix, a weekday or a syslog priority before a log time is refused; a header word is not', () => {
  const rg = (h) => h + '\n1,2\n3,4,5';
  for (const h of ['INFO 12:00:00 start, a', 'WARN  12:00:00.5 x, y', 'I1226 12:00:00.123456 1 f.go:1] a, b', 'Thu Dec 25 12:00:00 2026 a, b', 'Dec 25 2026 12:00:00 a, b',
    '2026 Dec 25 12:00:00 a, b', '<13>Dec 25 12:00:00 host app: a, b', 'app | 2024-01-01 12:00:00 a, b']) assert.equal(looksLikeCsvLoosely(rg(h)), false, h);
  for (const h of ['Room 101 12:00:00 slot,End', 'Market 09:00:00 open,close', 'Maybe 12:00:00 x,y', 'Item[1]: price,qty']) assert.equal(looksLikeCsvLoosely(rg(h)), true, h);
});

test('looksLikeCsvLoosely: a TSV with times, a time cell "09:00:00 AM," keep the hint; a localized month\'s log is refused', () => {
  assert.equal(looksLikeCsvLoosely('1\t12:00:00\tstart\n2\t12:05:00\tstop\textra\n3\t12:10:00\tend'), true);
  for (const h of ['Mon 09:00:00 AM,Open,Desk A', '101 12:00:00 slot,End,Room', 'Error 12:00:00 count,b,c']) assert.equal(looksLikeCsvLoosely(h + '\n1,2\n3,4,5'), true, h);
  for (const h of ['Okt 25 12:00:00 host app: a, b', 'M\u00e4r. 25 12:00:00 host app: a, b']) assert.equal(looksLikeCsvLoosely(h + '\n1,2\n3,4,5'), false, h);
});

test('looksLikeCsvLoosely: "Race 1 10:00:00" is no month and day; a " | " after the time is a log\'s', () => {
  assert.equal(looksLikeCsvLoosely('Race 1 10:00:00 Heat A, Lane 4, 52.31\n1,2\n3,4,5'), true);
  assert.equal(looksLikeCsvLoosely('12:00:00 | INFO | started, pid 4\n1,2\n3,4,5'), false);
  assert.equal(looksLikeCsvLoosely('Dez. 25 12:00:00 host a, b\n1,2\n3,4,5'), false);
});

test('csvToJson: a first row of numbers and dates is said as read for the header; one with a name is not', () => {
  assert.equal(csvToJson('2024-01-01,3\n2024-01-02,4\n', ',').numHeader, true);
  assert.equal(csvToJson('12:00:00,3\n12:00:01,4\n', ',').numHeader, true);
  assert.equal(csvToJson('date,3\n2024-01-02,4\n', ',').numHeader, false);
});

test('looksLikeCsvLoosely: whole and other languages\' month names start a log line; an English word is a header', () => {
  const rg = (h) => h + '\n1,2\n3,4,5';
  for (const m of ['Oktober', 'Dezember', 'März', 'Juni', 'Juli', 'janvier', 'février', 'octubre', 'dicembre', 'sept.', 'paź', 'gru', 'maj', 'Eki', 'loka', 'mrz', 'Okt']) assert.equal(looksLikeCsvLoosely(rg(`${m} 25 12:00:00 host a, b`)), false, m);
  for (const h of ['25 Okt 12:00:00 host a, b', '12:00:00| INFO | a, b']) assert.equal(looksLikeCsvLoosely(rg(h)), false, h);
  for (const w of ['Race', 'Set', 'Gen', 'Out', 'Lane', 'Room']) assert.equal(looksLikeCsvLoosely(rg(`${w} 1 10:00:00 Heat A, Lane 4, 52.31`)), true, w);
});

test('csvToJson: a first row of dates is a data row only when the row under it has dates there too', () => {
  const h = (t) => csvToJson(t, ',').numHeader;
  for (const t of ['2024-01-01,2024-01-02\n3,4\n', '08:00,09:00,10:00\n1,2,3\n', '1.2.10,1.2.11\nyes,no\n']) assert.equal(h(t), false, t);
  for (const t of ['2024-01-01,3\n2024-01-02,4\n', '2024-01-01,3\n,4\n', '2024-01-01,3\n', '2024,2025\n1,2\n']) assert.equal(h(t), true, t);
});

test('a log of "set 25", "gen 3" is no table; an N/A under a first row of dates leaves its note', () => {
  for (const w of ['set', 'out', 'gen', 'mag']) assert.equal(looksLikeCsvLoosely(`${w} 25 12:00:00 host started, ok\n1,2\n3,4,5`), false, w);
  for (const h of ['set 1 10:00:00 heat a,heat b', 'out 12 10:30:00 gate north,count']) assert.equal(looksLikeCsvLoosely(h + '\n1,2\n3,4,5'), true, h);
  assert.equal(csvToJson('2024-01-01,3\nN/A,4\n2024-01-03,5\n', ',').numHeader, true);
  assert.equal(csvToJson('2024-01-01,2024-01-02\n-,\n3,4\n', ',').numHeader, false);
});

test('CSV: a pivot with an empty corner; lists, code and indented lines are no tables', () => {
  for (const s of ['\tQ1\tQ2\nNorth\t1\t2\nSouth\t3\t4\n', '\ufeff\n \n\tQ1\nNorth\t1\n', ',a,b\n0,1,2\n', 'name,notes\nx,\ny,\n']) assert.equal(looksLikeCsv(s), true, JSON.stringify(s));
  for (const s of ['1,\n2,\n3,\n', 'let a = 1;\nlet b = 2;\n', '\tone\n\ttwo\n', 'a,,\nb,,\n']) assert.equal(looksLikeCsv(s), false, JSON.stringify(s));
});

test('CSV: a long quoted text first runs out of no stack', () => {
  const long = 'abcd'.repeat(3 << 20);
  assert.equal(looksLikeCsv(`"${long}"`), false);
  assert.equal(looksLikeCsv(`"${long}",b\n1,2\n`), true);
  assert.equal(looksLikeCsv('"a""b","c"\n"1","2"\n'), true);
});

test('CSV: the delimiter the rows fit, a sep= line before all, a name with #', () => {
  assert.deepEqual(JSON.parse(csvToJson('id;Name (last, first, middle)\n1;Smith\n').text), [{ id: 1, 'Name (last, first, middle)': 'Smith' }]);
  assert.deepEqual(JSON.parse(csvToJson('a,b;c;d\n1,2\n').text), [{ a: 1, 'b;c;d': 2 }]);
  assert.deepEqual(JSON.parse(csvToJson('sep=;\ra;b\r1;2\r').text), [{ a: 1, b: 2 }]);
  assert.deepEqual(JSON.parse(csvToJson('sep=;\na;b\n1;2\n', '\t').text), [{ a: 1, b: 2 }]);
  assert.equal(csvDelimiterOfName('Q#1.csv'), true); assert.equal(csvDelimiterOfName('Q?1.tab'), '\t');
});

test('CSV: cells that are JSON are still read so, those that only look it are text', () => {
  const v = ['[1]', '[ ]', '{ }', '{"a": 1}', '[true]', '[-1]', '[[]]', '["x"]', '[null, 2]', '[INFO]', '[,{', '{a}', '[tru]', '[ {"a": 1} ]'];
  const got = JSON.parse(csvToJson('a\n' + v.map((x) => '"' + x.replace(/"/g, '""') + '"').join('\n') + '\n').text).map((o) => o.a);
  assert.deepEqual(got, v.map((x) => { try { return JSON.parse(x); } catch { return x; } }));
});

test('CSV: the rows choose the delimiter of a table, not whether a text is one; blank lines first', () => {
  for (const s of ['We met Ann, Bob, and Carl; it went well\nThey left early; we stayed\n', 'int a, b, c; // three\nint d; // one\n', 'SELECT a, b, c FROM t; -- all\nDELETE FROM t; -- none\n']) assert.equal(looksLikeCsv(s), false, s);
  assert.equal(looksLikeCsvLoosely('\treturn a\n\tpass\n'), false);
  assert.deepEqual(JSON.parse(csvToJson('\n\n\tQ1\tQ2\nN\t1\t2\n').text), [{ 'column 1': 'N', Q1: 1, Q2: 2 }]);
  assert.deepEqual(JSON.parse(csvToJson('\n\na;b\n1;2\n').text), [{ a: 1, b: 2 }]);
  for (const [n, d] of [['list.csv?raw=true', true], ['Q#1.csv', true], ['a.tab#x', '\t'], ['https://example.com/x?f=a.csv', null]]) assert.equal(csvDelimiterOfName(n), d, n);
});

test('CSV: two columns, commas in the header\'s brackets: a table by tabs or ;, not code', () => {
  for (const d of ['\t', ';']) {
    assert.equal(looksLikeCsv(['name|address (street, city, zip)', 'Ann|Main 1', 'Bob|High 2', 'Cy|Low 3', ''].join('\n').replaceAll('|', d)), true, JSON.stringify(d));
    assert.equal(looksLikeCsv(`foo (a, b, c);${d === ';' ? ' ' : d}// one\nbar ();${d === ';' ? ' ' : d}// two\nbaz ();${d === ';' ? ' ' : d}// three\n`), false, JSON.stringify(d));
  }
  assert.equal(looksLikeCsv('name\taddress (street, city)\nAnn\tMain 1\nBob\t\nCy\tLow 3\n'), true);
  assert.equal(looksLikeCsv('foo (a, b);\nbar (c, d);\nbaz ();\n'), false);
});
test('CSV: commas in a header\'s brackets, rows split by ;', () => {
  const s = 'id;name;address (street, city, zip, country)\n1;Ann;Main\n2;Bob;High\n';
  assert.equal(looksLikeCsv(s), true);
  assert.equal(JSON.parse(csvToJson(s).text)[1].name, 'Bob');
  for (const x of ['int a, b, c; // three\nint d; // one\nint e; // one\n', 'We met Ann, Bob, and Carl; it went well\nThey left; we stayed\nWe slept; it rained\n']) assert.equal(looksLikeCsv(x), false, x);
  assert.equal(csvDelimiterOfName('data.csv?v=1.json'), true);
  for (const [n, d] of [['x.csv#2.json', null], ['list.json?x=a.csv', null], ['Q?1.csv', true]]) assert.equal(csvDelimiterOfName(n), d, n);
  for (const x of ['printf (a, b, c); // one\nfoo (); // two\nbar (); // three\n', 'INSERT INTO t (a, b, c); -- one\nDELETE; -- two\nCOMMIT; -- three\n']) assert.equal(looksLikeCsv(x), false, x);
});
