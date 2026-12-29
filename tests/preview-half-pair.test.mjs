// a search preview starting at half a pair that stands alone after an emoji
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchPreview } from '../js/fuzzy.js';

test('the emoji before a half alone is not halved', () => {
  const t = 'z'.repeat(60) + '\u{1f600}\ude00' + 'w'.repeat(19) + 'needle';
  assert.equal(matchPreview(t, t.indexOf('needle')).match(/<U\+DE00>/g).length, 1);
  assert.equal(matchPreview('\u{1f600}'.repeat(100) + 'needle', 200), '…' + '\u{1f600}'.repeat(10) + 'needle');
});
