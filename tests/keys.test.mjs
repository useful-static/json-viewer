import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modKey, keyLetter } from '../js/keys.js';

test('keyLetter: a Latin letter as typed, another script\'s by its place, punctuation as typed', () => {
  assert.equal(keyLetter({ key: 'o', code: 'KeyS' }), 'o'); // (Dvorak)
  assert.equal(keyLetter({ key: 'Z', code: 'KeyZ' }), 'z');
  assert.equal(keyLetter({ key: 'а', code: 'KeyF' }), 'f'); // (Russian)
  assert.equal(keyLetter({ key: 'я', code: 'KeyZ' }), 'z');
  assert.equal(keyLetter({ key: ';', code: 'KeyZ' }), ';'); // (Dvorak's ; at KeyZ: no undo)
  assert.equal(keyLetter({ key: '?', code: 'KeyM' }), '?'); // (AZERTY: no minify)
  assert.equal(keyLetter({ key: 'Enter', code: 'Enter' }), 'enter');
});

test('modKey: Ctrl alone off a Mac, never with Alt (AltGr)', () => {
  assert.equal(modKey({ ctrlKey: true }), true);
  assert.equal(modKey({ ctrlKey: true, altKey: true }), false);
  assert.equal(modKey({ metaKey: true }), false);
});

test('keyLetter: a vowel sign, or a key named while an IME composes, by its place', () => {
  assert.equal(keyLetter({ key: '\u0947', code: 'KeyS' }), 's'); // (Hindi InScript)
  assert.equal(keyLetter({ key: '\u093f', code: 'KeyF' }), 'f');
  assert.equal(keyLetter({ key: 'Process', code: 'KeyZ' }), 'z');
  assert.equal(keyLetter({ key: 'Unidentified', code: 'KeyS' }), 's');
  assert.equal(keyLetter({ key: ';', code: 'KeyZ' }), ';'); // (ASCII punctuation keeps its own)
  assert.equal(keyLetter({ key: 'Enter', code: 'Enter' }), 'enter');
});
