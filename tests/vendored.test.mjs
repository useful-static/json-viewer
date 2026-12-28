// what js/editor.js uses of CodeMirror that is not its API: gone from a new vendor/codemirror.mjs, typing on Android goes astray unsaid
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cm = readFileSync(new URL('../vendor/codemirror.mjs', import.meta.url), 'utf8');
test("CodeMirror's hold on the browser's caret after a mark on Android can still be ended", () => {
  for (const s of ['this.androidSelection = -1;', 'endAndroidSelection() {', 'view.inputState.androidSelection > -1', 'this.inputState = new ']) assert.ok(cm.includes(s), s);
});
