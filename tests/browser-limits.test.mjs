// what a browser's limits and other encodings change: said, or read right
import test from 'node:test';
import assert from 'node:assert/strict';
import { utf8Text } from '../js/wasm-parse.js';
import { patternOf } from '../js/validate-worker.js';

const EUC_JP = Uint8Array.from([0x5b, 0x22, 0xcc, 0xbe, 0xc1, 0xb0, 0x22, 0x2c, 0x22, 0xbb, 0xb3, 0xc5, 0xc4, 0x22, 0x2c, 0x22, 0xc5, 0xec, 0xb5, 0xfe, 0x22, 0x2c, 0x22, 0xbd, 0xbb, 0xbd, 0xea, 0x22, 0x5d]);

test('EUC-JP without a charset keeps its bytes and is named; a damaged UTF-8 text stays UTF-8', () => {
  const r = utf8Text(EUC_JP); assert.equal(r.encoding, 'windows-1252'); assert.ok(r.maybe.includes('EUC-JP'));
  assert.equal(utf8Text(EUC_JP, 'euc-jp').text, '["名前","山田","東京","住所"]');
  const b = new TextEncoder().encode('{"a": "déjà vu", "b": "été"}'), bad = Uint8Array.from([...b.subarray(0, 8), 0x9c, 0xe1, 0x85, 0xff, 0xb3, 0x90, 0xf9, ...b.subarray(8)]);
  assert.equal(utf8Text(bad).encoding, 'utf-8');
  // (ASCII first, the letters and the damage past its first 256 KB: read as EUC-JP by its head, every "é" was "Ã©")
  const e = new TextEncoder(), far = Uint8Array.from([...e.encode('{"level": "info"}\\n'.repeat(20000) + '"Müller, Größe'), 0xfc, ...e.encode(' Zürich"')]);
  const f = utf8Text(far); assert.equal(f.encoding, 'utf-8'); assert.ok(f.text.includes('Größe')); assert.equal(f.badBytes, 1);
});

test('bytes that are no character are counted in UTF-16 too', () => {
  const b = Uint8Array.from([0xff, 0xfe, 0x5b, 0, 0x31, 0, 0x5d]), r = utf8Text(b);
  assert.equal(r.encoding, 'UTF-16LE'); assert.equal(r.badBytes, 1);
  assert.equal(utf8Text(b.subarray(0, 6)).badBytes, undefined);
});

test('a pattern given up on by the engine is no verdict', () => {
  const ok = patternOf('^(?:a|b)*$', 'u', true); assert.equal(ok.test('abab'), true); assert.equal(ok.test('abc'), false);
  const real = RegExp.prototype.test; RegExp.prototype.test = () => false; const p = patternOf('^(?:a|b)*$', 'u', true); // (as WebKit answers past its limit)
  try { assert.throws(() => p.test('abab'), /could not finish the pattern/); } finally { RegExp.prototype.test = real; }
});
