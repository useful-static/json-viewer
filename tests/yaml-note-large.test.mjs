// YAML: the note on what 1.1 reads otherwise names the value as the page holds it
import test from 'node:test';
import assert from 'node:assert/strict';
import { differs11 } from '../js/yaml-fast.js';

test('1e400 is not said to be Infinity', () => {
  assert.deepEqual(differs11('1e400'), ['1e400', '"1e400"']);
  assert.deepEqual(differs11('-1e999'), ['-1e999', '"-1e999"']);
  assert.deepEqual(differs11('1e3'), ['1000', '"1e3"']);
});
