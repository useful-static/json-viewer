// Repair: what the repairer took out of a good part of the text -- a comma, a text's last + -- kept
import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonrepair as lib } from '../vendor/jsonrepair.mjs';
import { keepGood } from '../js/repair-worker.js';

const fixed = (t) => lib(keepGood(t) ?? t);
test('an empty array or object shut by the other closer: no comma before it is taken', () => {
  assert.equal(fixed('{"Lee, Ann": [}}'), '{"Lee, Ann": []}'); // ({"Lee Ann": []})
  assert.equal(fixed('{"a": 1, "b": [}}'), '{"a": 1, "b": []}'); // ({"a": 1 "b": []}, no JSON)
  assert.equal(keepGood('{"a": "[}", \'b\': \'{]\'}'), null);
});
test('a text ending in + without its closing quote keeps it', () => {
  for (const s of ['A+', 'C++', '18+', 'a+b+']) {
    assert.deepEqual(JSON.parse(fixed(`{"g": "${s},\n "n": "x"}`)), { g: s, n: 'x' });
    assert.deepEqual(JSON.parse(fixed(`{"g": "${s}, "n": "x"}`)), { g: s, n: 'x' });
    assert.deepEqual(JSON.parse(fixed(`{"g": "${s}\n}`)), { g: s });
  }
  for (const t of ['{"a": "b+, ", "z": 1}', '{"a": "x" +\n "y"}', '{"a": "A+",\n "b": 1}', '{"a": "first +\n second"}']) assert.equal(keepGood(t), null);
});
