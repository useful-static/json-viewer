import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PieceText, flatText } from '../js/piece-text.js';

// a PieceText must read exactly as the string it stands for
function same(p, s, what) {
  assert.equal(p.length, s.length, what);
  assert.equal(p.toString(), s, what);
  assert.equal(flatText(p), s, what);
  for (let i = -1; i <= s.length; i++) assert.equal(String(p.charCodeAt(i)), String(s.charCodeAt(i)), `${what}: charCodeAt(${i})`);
  for (const c of ['l', '<', '1', '\n']) for (let i = -2; i <= s.length + 1; i++) assert.equal(p.lastIndexOf(c, i), s.lastIndexOf(c, i), `${what}: lastIndexOf(${JSON.stringify(c)}, ${i})`);
  for (let a = 0; a <= s.length; a += 1 + (s.length >> 4)) {
    for (let b = a; b <= s.length + 2; b += 1 + (s.length >> 5)) assert.equal(p.slice(a, b), s.slice(a, b), `${what}: slice(${a}, ${b})`);
  }
  assert.equal(p.slice(), s, what);
  assert.equal(p.slice(3), s.slice(3), what);
  assert.equal(p.slice(5, 2), '', what); // (b before a: empty, as a string's)
}

test('PieceText reads as the string after each of a chain of random edits', () => {
  let seed = 7;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % k; };
  const INS = ['', 'x', '"key": 1,\n', 'é😀', '\n\n', 'a'.repeat(40)];
  for (const start of ['', 'a', '{"a": [1, 2, 3], "b": "text"}\n'.repeat(20)]) {
    let p = PieceText.of(start), s = start;
    same(p, s, 'start');
    for (let step = 0; step < 300; step++) {
      const from = rnd(s.length + 1), to = Math.min(s.length, from + (rnd(3) ? rnd(4) : rnd(60)));
      const ins = INS[rnd(INS.length)];
      p = p.edit(from, to, ins);
      s = s.slice(0, from) + ins + s.slice(to);
      if (step % 15 === 0 || s.length < 50) same(p, s, `step ${step} [${from},${to}) <- ${JSON.stringify(ins)}`);
      else { assert.equal(p.toString(), s, `step ${step}`); assert.equal(p.length, s.length); }
      assert.ok(p.parts.every((x) => x.length > 0), 'no empty piece');
    }
  }
});

test('PieceText edits at the ends, all of it, and sharing', () => {
  const base = PieceText.of('hello world');
  same(base.edit(0, 0, '>> '), '>> hello world', 'at the start');
  same(base.edit(11, 11, '!'), 'hello world!', 'at the end');
  same(base.edit(0, 11, ''), '', 'all deleted');
  same(base.edit(0, 11, 'x'), 'x', 'all replaced');
  same(base.edit(5, 6, ''), 'helloworld', 'one char deleted');
  // an edit makes a new text; the old one reads as before
  const a = base.edit(5, 5, ','), b = a.edit(0, 5, 'HELLO');
  same(base, 'hello world', 'the original');
  same(a, 'hello, world', 'one edit');
  same(b, 'HELLO, world', 'two edits');
  assert.deepEqual(b.parts, ['HELLO', ',', ' world']); // the replaced piece only; the rest shared
  same(PieceText.of('').edit(0, 0, 'abc'), 'abc', 'into the empty text');
  // reads that jump between pieces, back and forth (the last piece is cached)
  const many = Array.from({ length: 50 }, (_, i) => i).reduce((t, i) => t.edit(t.length, t.length, `<${i}>`), PieceText.of(''));
  const want = Array.from({ length: 50 }, (_, i) => `<${i}>`).join('');
  for (const i of [200, 3, 150, 0, want.length - 1, 77, 76, 78]) assert.equal(many.charCodeAt(i), want.charCodeAt(i), `charCodeAt(${i})`);
});

test('editMany is the edits one by one, in one pass', () => {
  let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let round = 0; round < 200; round++) {
    let base = PieceText.of('abcdefghijklmnopqrstuvwxyz0123456789'.repeat(1 + rnd(3)));
    for (let j = rnd(4); j > 0; j--) { const a = rnd(base.length + 1), b = a + rnd(base.length - a + 1); base = base.edit(a, b, 'XY'.slice(0, rnd(3))); }
    const changes = []; let pos = 0;
    while (pos <= base.length && changes.length < 12) { const from = pos + rnd(6); if (from > base.length) break; const to = Math.min(base.length, from + rnd(4)); changes.push([from, to, 'Q'.repeat(rnd(3))]); pos = to + (rnd(2) ? 1 : 0); if (to === base.length) break; }
    let one = base; for (let i = changes.length - 1; i >= 0; i--) one = one.edit(...changes[i]);
    const many = base.editMany(changes);
    assert.equal(many.toString(), one.toString(), JSON.stringify(changes));
    assert.equal(many.length, one.length);
  }
  assert.equal(PieceText.of('abc').editMany([[2, 3, ''], [0, 1, '']]), null); // out of order
});
