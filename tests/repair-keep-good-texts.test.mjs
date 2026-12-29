// Repair: keepGood leaves a good text's own brackets alone where a quote is missing before it, and stays in time
import test from 'node:test';
import assert from 'node:assert/strict';
import { keepGood } from '../js/repair-worker.js';

test('brackets inside a good text are kept after a missing quote on its line', () => {
  for (const t of ['{"g": "A, "t": "[}", "z": 1}', '{"g": "A, "re": "^[a-z{]+$", "z": 1}', '{"g": "A, "t": "a[{]b", "z": 1,}']) assert.equal(keepGood(t), null, t);
  assert.equal(keepGood('{"a": 1, "b": [}}'), '{"a": 1, "b": []}}');
  assert.equal(keepGood('{"g": "A,\n "b": {]}'), '{"g": "A,\n "b": {}]}');
});
test('100,000 characters made to be slow', () => {
  for (const t of ['{"a": 1, "b" 2, x: ' + '\\"'.repeat(5e4) + '}', "{a: '" + "\\'".repeat(5e4) + '}', '{"a": "x+' + ' '.repeat(1e5) + 'b", c: 1}']) { const s = performance.now(); keepGood(t); assert.ok(performance.now() - s < 1000, t.slice(0, 20)); }
});
