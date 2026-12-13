// The read-only view indexes line starts instead of holding one string per
// line: each line it slices must be the line text.split('\n') gives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineStartsOf } from '../js/code-view.js';
import { generatedDoc } from './sample-docs.mjs';

const slice = (text, starts, i) => text.slice(starts[i], i + 1 < starts.length ? starts[i + 1] - 1 : text.length);

test('lineStartsOf cuts lines exactly as split("\\n")', () => {
  const texts = ['', '\n', '\n\n', 'a', 'a\n', '\na', '{\r\n  "a": 1\r\n}\r\n', '[1,\n2,\n\n3]', JSON.stringify(generatedDoc(), null, 2)];
  for (const t of texts) {
    const want = t.split('\n');
    const starts = lineStartsOf(t);
    assert.ok(starts instanceof Int32Array);
    assert.equal(starts.length, want.length, JSON.stringify(t.slice(0, 40)));
    for (let i = 0; i < want.length; i++) assert.equal(slice(t, starts, i), want[i], `line ${i} of ${JSON.stringify(t.slice(0, 40))}`);
  }
});

test('lineStartsOf: a lone \\r is a line break too (an old Mac file); \\r\\n one break', () => {
  for (const t of ['{\r  "a": 1,\r  "b": 2\r}', 'a\r\nb\rc\nd\r', '\r\r\n\r']) {
    const want = t.split(/\n|\r(?!\n)/);
    const starts = lineStartsOf(t);
    assert.equal(starts.length, want.length, JSON.stringify(t));
    for (let i = 0; i < want.length; i++) assert.equal(slice(t, starts, i), want[i], `line ${i} of ${JSON.stringify(t)}`);
  }
});
