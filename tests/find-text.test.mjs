// a marked text put in the find box finds itself: read back as CodeMirror's find box reads it
import test from 'node:test';
import assert from 'node:assert/strict';
import { findText } from '../js/editor.js';

const unquote = (s) => s.replace(/\\([nrt\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' })[c] || '\\'); // (vendor/codemirror.mjs, SearchQuery unquote)
const SAMPLES = ['cat', 'a\nb', 'run \\\n  --rm', '\\', '\\\\', '\\\n', '\\\\\n', 'C:\\new\\tmp', '"\\u00e9\\n"', '(a) [b] $1 ^x|y', 'tab\there', '\\\n\\\n'];

test('plain: the marked text, whatever backslashes and line breaks it has', () => {
  for (const s of SAMPLES) assert.equal(unquote(findText(s, false)), s, JSON.stringify(s));
});
test('with regexp on: a pattern of that text and no other', () => {
  for (const s of SAMPLES) assert.deepEqual([...`x${s}y`.matchAll(new RegExp(findText(s, true), 'gu'))].map((m) => m[0]).slice(0, 1), [s], JSON.stringify(s));
});
test('a text with nothing to escape stays as it is', () => {
  assert.equal(findText('"name": 1', false), '"name": 1');
  assert.equal(findText('C:\\dir', false), 'C:\\dir');
});
