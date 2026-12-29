// A YAML line past its 300 coloured boxes: its right-to-left words keep a box each, or the row's keys are drawn from the last to the first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightYamlLine } from '../js/code-view.js';

test('right-to-left words past the coloured part: a box each, 64 at most', () => {
  const row = (n, k) => 'a: {' + Array.from({ length: n }, (_, i) => (i < n - k ? `k${i}: 1` : `שלום${i}: עולם`)).join(', ') + '}';
  const h = highlightYamlLine(row(90, 3));
  assert.equal((h.match(/<span>[^<]*[\u0590-\u05ff][^<]*<\/span>/g) || []).length, 6);
  assert.equal(h.replace(/<[^>]*>/g, ''), row(90, 3));
  assert.equal((highlightYamlLine(row(200, 100)).match(/<span/g) || []).length, 364);
});
