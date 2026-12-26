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

test('the oldest texts are let go', () => {
  const k = new Kept(); for (let i = 0; i < 20; i++) k.add('[' + i + ']');
  assert.deepEqual(k.where('[0]'), []);
  assert.deepEqual(k.where('[19]'), [null]);
  assert.equal(k.list.length, 8);
});
