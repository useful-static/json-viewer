// a CSV longer than the engine's longest text is refused before it is written, in words; one that fits is written as before
import test from 'node:test';
import assert from 'node:assert/strict';
import { csvRoom, toCSV } from '../js/csv.js';
import { parse } from '../js/json-parse.js';
test('sparse rows past the longest text are refused at once, said with what to do', () => {
  const items = Array.from({ length: 60000 }, (_, i) => ({ type: 'object', children: [{ key: `c${i % 10000}`, node: { type: 'number', raw: '1' } }] })), t0 = performance.now();
  assert.throws(() => toCSV({ type: 'array', children: items }), /^Error: the CSV would be over 572 MB, .*60,000 rows of 10,000 columns.*jq/);
  assert.ok(performance.now() - t0 < 2000);
});
test('up to the longest text nothing is refused, one past it is', () => {
  let max = 2 ** 29 - 24; try { 'x'.repeat(max + 1); max = null; } catch { /* (V8's, as here) */ }
  if (max === null) return;
  assert.doesNotThrow(() => csvRoom('', max - 2, 1)); assert.throws(() => csvRoom('', max - 1, 1), /would be over 511 MB/);
  const r = csvRoom('a', 0, 1); r.line({ length: max - 4 }); assert.doesNotThrow(() => r.text([])); r.line({ length: 0 }); assert.throws(() => r.text([]), /would be over/);
});
test('a small one is written as before', () => { assert.equal(toCSV(parse('[{"a":1},{"b":"x"},{}]').root), 'a,b\n1,\n,x\n,\n'); assert.equal(toCSV(parse('[{"a":null}]').root), 'a\nnull\n'); });

