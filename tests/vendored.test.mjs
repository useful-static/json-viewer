// what js/editor.js uses of CodeMirror that is not its API: gone from a new vendor/codemirror.mjs, typing on Android goes astray unsaid
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cm = readFileSync(new URL('../vendor/codemirror.mjs', import.meta.url), 'utf8');
// (without them each word erased or typed over in a one-line text of 5 MB holds 5 MB, unsaid)
test('what an edit cuts from a long line can still be given strings of its own', async () => {
  assert.ok((cm.match(/dom\.cmTile = this;/g) || []).length > 0, 'cmTile');
  assert.match(cm.slice(cm.indexOf('var TextTile = class')).slice(0, 400), /this\.text = text;/, 'the text of a tile');
  const { Text } = await import('../vendor/codemirror.mjs'), t = Text.of(['x'.repeat(100), 'yy', 'z'.repeat(100)]), p = t.slice(90, 110);
  assert.equal(Object.hasOwn(Text.prototype, 'slice'), true); assert.equal(p.toString(), 'x'.repeat(10) + '\nyy\n' + 'z'.repeat(6)); assert.ok(Array.isArray(p.text), 'a leaf has its lines in text');
});
test("CodeMirror's hold on the browser's caret after a mark on Android can still be ended", () => {
  for (const s of ['this.androidSelection = -1;', 'endAndroidSelection() {', 'view.inputState.androidSelection > -1', 'this.inputState = new ']) assert.ok(cm.includes(s), s);
});
