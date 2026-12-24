import { test } from 'node:test';
import assert from 'node:assert/strict';
import { multipleOfExact } from '../js/validate-worker.js';

test('multipleOf is exact by the numbers\' decimals, not a double\'s remainder or a 12-digit tolerance', () => {
  // (the JSON Schema Test Suite's and python-jsonschema's verdicts)
  assert.equal(multipleOfExact(3.0000000000001, 1), false);
  assert.equal(multipleOfExact(1e-13, 1), false);
  assert.equal(multipleOfExact(1e308, 0.123456789), false);
  assert.equal(multipleOfExact(0.00751, 0.0001), false);
  assert.equal(multipleOfExact(0.3, 0.1), true);
  assert.equal(multipleOfExact(0.0075, 0.0001), true);
  assert.equal(multipleOfExact(19.99, 0.01), true);
  assert.equal(multipleOfExact(4.5, 1.5), true);
  assert.equal(multipleOfExact(1e308, 0.5), true);
  assert.equal(multipleOfExact(-6, 3), true);
});
