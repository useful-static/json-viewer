// A tag character in a table cell shown in quotes, by its code point; a flag emoji of 3 to 6 letters, no fewer and no more, kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parseCompact } from '../js/json-compact.js';
import { tableWindow } from '../js/tree-query.js';
import { tableWindowC } from '../js/compact-query.js';
import { shownText } from '../js/fuzzy.js';

const tags = (s) => [...s].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join(''), END = '\u{e007f}', FLAG = '\u{1f3f4}';

test('a cell in quotes names the tag character, not half of it, in both trees', () => {
  for (const [v, want] of [['10' + tags('A'), '"10<U+E0041>"'], ['pay' + tags('B') + ' ', '"pay<U+E0042> "'], ['true' + tags('C'), '"true<U+E0043>"'], ['10\u200b', '"10<U+200B>"']]) {
    const text = JSON.stringify([{ v }, { v: 1 }]);
    for (const w of [tableWindow(parse(text).root, [], 0, 5), tableWindowC(parseCompact(text), [], 0, 5)]) assert.ok(JSON.stringify(w.rows).includes(JSON.stringify(want)), JSON.stringify(w.rows));
  }
});
test('a black flag with 2 letters or 7 is no flag emoji: every one of them shown', () => {
  for (const n of [1, 2, 7, 8, 11, 12]) assert.equal((shownText(FLAG + tags('a'.repeat(n)) + END).match(/<U\+E00/g) || []).length, n + 1, String(n));
  for (const n of [3, 4, 5, 6]) { const s = FLAG + tags('a'.repeat(n)) + END; assert.equal(shownText(s + s), s + s); }
});
