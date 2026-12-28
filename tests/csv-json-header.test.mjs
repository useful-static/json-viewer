// a table whose first row holds a JSON object: read as the header, and said
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { csvToJson } from '../js/csv-import.js';

test('JSON in the header is noted', () => {
  assert.equal(csvToJson('k1\t{"a":1,"b":"x"}\nk2\t{"a":2,"b":"y"}\n').numHeader, 'json');
  assert.equal(csvToJson('id\tdoc\n1\t{"a":1}\n').numHeader, false);
  assert.equal(csvToJson('id,{x}\n1,2\n').numHeader, false);
  assert.equal(csvToJson('1,2\n3,4\n').numHeader, true);
  assert.match(fs.readFileSync(new URL('../js/main.js', import.meta.url), 'utf8'), /f\.numHeader === 'json' \? 'with JSON in it'/);
});
