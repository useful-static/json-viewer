// A table with lines of spaces alone (js/csv-import.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCsv, csvToJson } from '../js/csv-import.js';

test('a line of spaces in or after a table is a blank one', () => {
  for (const s of ['id,n\n1,a\n2,b\n  ', 'id;n\r\n1;a\r\n   \r\n2;b\r\n ', 'id\tn\n1\ta\n2\tb\n  \n']) { assert.equal(looksLikeCsv(s), true, s); const r = csvToJson(s); assert.deepEqual(JSON.parse(r.text), [{ id: 1, n: 'a' }, { id: 2, n: 'b' }], s); assert.equal(r.shortRows, 0); }
  assert.equal(csvToJson('id,n\n1,a\n  \n2,b\n  ').blankSkipped, 1);
  assert.deepEqual(JSON.parse(csvToJson('id\n1\n  \n').text), [{ id: 1 }, { id: '  ' }]); // (one column: its cell, as before)
  assert.equal(looksLikeCsv('a, b\n  '), false);
});
