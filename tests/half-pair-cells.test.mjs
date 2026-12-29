// Half a surrogate pair in a table cell and a header: by its code point, as the tree has it, in both trees; a whole pair kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parseCompact } from '../js/json-compact.js';
import { tableWindow } from '../js/tree-query.js';
import { tableWindowC } from '../js/compact-query.js';
import { shownRe } from '../js/hidden.js';
import { shownText, matchPreview, jsonShown } from '../js/fuzzy.js';

test('half a pair in a cell is named, not drawn as U+FFFD', () => {
  for (const [json, want] of [['"\\ud800"', '"<U+D800>"'], ['"x\\udc00y"', 'x<U+DC00>y'], ['"\\ud800 "', '"<U+D800> "'], ['"\\ufffd"', '\ufffd'], ['"\\ud83d\\ude00"', '\u{1f600}'], ['"' + 'z'.repeat(119) + '\\ud83d\\ude00"', 'z'.repeat(119) + '…']]) {
    const text = `[{"v":${json}},{"v":1}]`;
    for (const w of [tableWindow(parse(text).root, [], 0, 5), tableWindowC(parseCompact(text), [], 0, 5)]) assert.equal(w.rows[0][0], want);
  }
});
test('its time grows with the text', () => {
  const s = '\ud83d'.repeat(1 << 20), t = performance.now(); s.replace(shownRe(), 'x');
  const l = '\ude00'.repeat(1 << 20); l.replace(shownRe(), 'x');
  assert.ok(performance.now() - t < 5000);
  assert.equal('\ud83d\ud83d\ude00\ude00'.replace(shownRe(), 'x'), 'x\u{1f600}x');
});
test('in a search result and a difference too; an emoji there kept whole', () => {
  assert.equal(shownText('x\ud800'), 'x<U+D800>'); assert.equal(matchPreview('x\ud801', 0), 'x<U+D801>'); assert.equal(JSON.parse(`"${jsonShown('\udc00')}"`), '\udc00');
  assert.equal(matchPreview('a\u{1f600}', 0), 'a\u{1f600}');
  assert.equal(matchPreview('\u{1f600}'.repeat(100) + 'needle', 200), '…' + '\u{1f600}'.repeat(10) + 'needle');
});
