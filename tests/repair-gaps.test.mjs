// Repair: a key with no value is given null, and said -- once
import test from 'node:test';
import assert from 'node:assert/strict';
import { repairNote, gapsSaid } from '../js/limits.js';

test('a key with no value given null is said', () => {
  const said = (a, b, did) => gapsSaid(repairNote(a, b), did);
  assert.equal(said('{"a": , "b": 1}', '{"a": null, "b": 1}'), 'a key with no value given null');
  assert.equal(said('{"a": ,\n "b":\n}', '{"a": null,\n "b": null\n}'), '2 keys with no value given null');
  assert.equal(said('{"a": }', '{"a": null}', ['a key with no value given null']), '');
  for (const [a, b] of [['{"a:,": 1, b: 2}', '{"a:,": 1, "b": 2}'], ['{"a": undefined}', '{"a": null}'], ['# say:, x\n{"a": None}', '\n{"a": null}'], ['{"a": None, }', '{"a": null }'], ['{"a": , "b": 1}', '{"a": "", "b": 1}']]) assert.equal(said(a, b), '', a);
  // (a value that begins with # is no comment: what follows it on its line is said)
  assert.equal(said('{"c": #fff, "b": , "d": 1}', '{"c": "#fff", "b": null, "d": 1}'), 'a key with no value given null');
});
