import test from 'node:test';
import assert from 'node:assert/strict';
import { Kept } from '../js/kept.js';

test('a text is kept where it was put, line ends aside', () => {
  const k = new Kept(); k.add('{\r\n}'); k.add('[1]', 'a'); k.add('[1]', 'b');
  assert.deepEqual(k.where('{\n}'), [null]);
  assert.deepEqual(k.where('[1]'), ['a', 'b']);
  assert.deepEqual(k.where('[2]'), []);
  const l = new Kept(); l.add('[\n1]', 'a');
  assert.deepEqual(l.where('[\r\n1]'), ['a']);
  assert.deepEqual(l.where('[\r1]'), ['a']);
});

test('a formatted text is kept where the one before it is, and that one still', () => {
  const k = new Kept(); k.add('[1]', 'a'); k.same('[1]', '[\n  1\n]'); k.same('[3]', '[ 3 ]');
  assert.deepEqual(k.where('[\n  1\n]'), ['a']);
  assert.deepEqual(k.where('[1]'), ['a']);
  assert.deepEqual(k.where('[ 3 ]'), []);
  assert.deepEqual(k.ids(), ['a', 'a']);
});

test('the text as it came stays, the oldest of the others are let go', () => {
  const k = new Kept(); k.add('[as it came]', null, true); for (let i = 0; i < 40; i++) k.add('[' + i + ']');
  assert.deepEqual(k.where('[as it came]'), [null]);
  assert.deepEqual(k.where('[0]'), []);
  assert.deepEqual(k.where('[39]'), [null]);
  assert.equal(k.list.length, 32);
});

test('texts are known by a hash, not held', () => {
  const k = new Kept(), big = '[' + '1,'.repeat(5e5) + '1]'; k.add(big, null, true); assert.equal(k.size(), big.length);
  for (let i = 2; i < 9; i++) k.add(big.replace('1', String(i)));
  assert.equal(k.size(), big.length);
  for (let i = 2; i < 9; i++) assert.deepEqual(k.where(big.replace('1', String(i))), [null]);
  assert.deepEqual(k.where(big.replace('1', '9')), []);
  assert.deepEqual(k.where(big.slice(0, -2) + '2]'), []);
  // (a text differing in one character's place, or two swapped, is another)
  const s = 'abcdefghij'.repeat(1000); const l = new Kept(); l.add(s);
  for (let i = 0; i < 300; i++) assert.deepEqual(l.where(s.slice(0, i) + s[i + 1] + s[i] + s.slice(i + 2)), []);
});
