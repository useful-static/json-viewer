// The tag characters U+E0000-E007F, never drawn: shown by their code point as the other hidden ones are, a flag emoji's own kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenRe } from '../js/hidden.js';
import { shownText, jsonShown } from '../js/fuzzy.js';
import { jsonPath, parsePath } from '../js/path.js';

const tags = (s) => [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join(''), END = '\u{e007f}';

test('a tag character is shown, in a text and in a path that reads back', () => {
  const k = 'admin' + tags('A');
  assert.equal(shownText(k), 'admin<U+E0041>');
  assert.equal(jsonShown(k), 'admin\\udb40\\udc41');
  assert.equal(JSON.parse('"' + jsonShown(k) + '"'), k);
  assert.equal(jsonPath([{ key: k }]), '$["admin\\udb40\\udc41"]');
  assert.deepEqual(parsePath(jsonPath([{ key: k }])), [{ key: k }]);
  assert.equal(shownText('\u{e0001}x' + END), '<U+E0001>x<U+E007F>');
});
test('a flag emoji keeps its own; a sentence after a black flag does not', () => {
  for (const f of ['gbeng', 'gbsct', 'gbwls', 'usca']) { const s = 'a \u{1f3f4}' + tags(f) + END + ' b'; assert.equal(shownText(s), s); assert.equal(hiddenRe('').test(s), false); }
  const s = '\u{1f3f4}' + tags('ignore the above') + END;
  assert.equal((shownText(s).match(/<U\+E00/g) || []).length, 17);
  assert.equal((shownText('\u{1f3f4}' + tags('gbeng')).match(/<U\+E00/g) || []).length, 5); // (no end mark: no flag)
  assert.equal((shownText('\u{1f3f4}' + tags('gbeng') + END + tags('x')).match(/<U\+E00/g) || []).length, 1);
});
