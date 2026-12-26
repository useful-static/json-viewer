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
  const k = new Kept(); k.add('[as it came]', null); for (let i = 0; i < 40; i++) k.add('[' + i + ']');
  assert.deepEqual(k.where('[as it came]'), [null]);
  assert.deepEqual(k.where('[0]'), []);
  assert.deepEqual(k.where('[39]'), [null]);
  assert.equal(k.list.length, 32);
});

const settled = async (k) => { while (k.packing) await new Promise((r) => { setTimeout(r, 5); }); };
test('the first and the newest text are held, the others known by a hash', async () => {
  const k = new Kept(), big = '[' + '1,'.repeat(5e5) + '1]', nth = (i) => big.replace('1', String(i)); k.add(big);
  for (let i = 2; i < 9; i++) k.add(nth(i));
  const held = () => k.list.filter((r) => r.text !== undefined).length;
  await settled(k); assert.equal(held(), 2);
  for (let i = 2; i < 9; i++) assert.deepEqual(k.where(nth(i)), [null]);
  assert.deepEqual(k.where(nth(9)), []);
  assert.deepEqual(k.where(big.slice(0, -2) + '2]'), []);
  assert.deepEqual(k.where(nth(3).replace(/,/g, ',')), [null]);
  await settled(k); assert.equal(held(), 2);
  k.rest(); await settled(k); assert.equal(held(), 1);
  assert.deepEqual(k.where(big), [null]); assert.deepEqual(k.where(nth(5)), [null]);
});
test('a question while the hashes are made is answered', async () => {
  const k = new Kept(), t = (i) => i + 'x'.repeat(3e6); for (let i = 0; i < 6; i++) k.add(t(i), 'id' + i);
  for (let i = 0; i < 6; i++) assert.deepEqual(k.where(t(i)), ['id' + i]);
  assert.deepEqual(k.where(t(7)), []); await settled(k);
  for (let i = 5; i >= 0; i--) assert.deepEqual(k.where(t(i)), ['id' + i]);
  assert.deepEqual(k.where('0' + 'x'.repeat(2999999) + 'y'), []);
  // (CRLF: a slice may end between \r and \n)
  const c = new Kept(), w = 'a' + '\r\n'.repeat(2e6); c.add('1'); c.add(w, 'w'); c.add('2'); await settled(c);
  assert.equal(c.list[1].text, undefined); assert.deepEqual(c.where(w.replace(/\r/g, '')), ['w']);
});
