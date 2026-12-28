// the cells a spreadsheet would read as another number, counted by both CSV writers; the text itself as before
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parseCompact } from '../js/json-compact.js';
import { csvC } from '../js/compact-query.js';
import { toCSV, sheetCount, defusedCount } from '../js/csv.js';

const count = (j, want, text) => {
  for (const f of [() => toCSV(parse(j).root), () => csvC(parseCompact(j), 0)]) { sheetCount.n = 0; const out = f(); assert.equal(sheetCount.n, want, j); if (text) assert.equal(out, text); }
};
test('leading zeros and integers of 16 digits and more', () => {
  count('[{"zip":"007","n":1}]', 1, 'zip,n\n007,1\n');
  count('[{"a":9007199254740993},{"a":"4111111111111111"}]', 2, 'a\n9007199254740993\n"4111111111111111"\n');
  count('[["0123",12345678901234567890]]', 2);
  count('[{"a":123456789012345},{"a":"0"},{"a":0.5},{"a":"0.5"},{"a":"A007"},{"a":"2026-12-27"},{"a":1.23456789012345678},{"a":["007"]}]', 0);
});

test('texts a spreadsheet reads as a date or a number; a repeated key counted once', () => {
  count('[{"s":"3/4","p":"12E3"},{"s":"1-2","p":"3/45"}]', 3); count('[{"n":12E3},{"n":"1/2/3"},{"n":"10:30"}]', 0);
  for (const f of [() => toCSV(parse('[{"a":"=1","a":"=2"}]').root), () => csvC(parseCompact('[{"a":"=1","a":"=2"}]'), 0)]) { defusedCount.n = 0; f(); assert.equal(defusedCount.n, 1); }
});

test('digits past the 15th that are zeros already are not counted', () => { count('[{"t":1700000000000000000},{"t":100000000000000000000}]', 0); });
