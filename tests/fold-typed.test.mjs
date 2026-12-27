// what a keyboard has finds what a text holds (fuzzy.js fold), in both searches, and the place of the match
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parseCompact } from '../js/json-compact.js';
import { searchC } from '../js/compact-query.js';
import { fold, foldWhole, fuzzyScorer, searchTree } from '../js/fuzzy.js';

const FINDS = [
  ['da nang', 'Đà Nẵng'], ['orsted', 'Ørsted'], ['lodz', 'Łódź'], ['aeble', 'Æble'], ['coeur', 'CŒUR'], ['reykjavid', 'Reykjavið'], ['hamrun', 'Ħamrun'],
  ['احمد', 'أحمد'], ['احمد', 'ا\u0654حمد'], ['محمد', 'مُحَمَّد'], ['سلام', 'ســـلام'], ['كتابي', 'کتابی'], ['على', 'علي'], ['مكتبه', 'مكتبة'], ['موسسة', 'مؤسسة'], ['موسسة', 'مو\u0654سسة'],
  ['カタカナ', 'ｶﾀｶﾅ'], ['ガス', 'ｶﾞｽ'], ['パン', 'ﾊﾟﾝ'], ['123', '١٢٣'], ['456', '۴۵۶'], ['789', '７８９'],
  ["don't", 'don’t'], ['"yes"', '“yes”'], ['2020-2024', '2020–2024'], ['e-mail', 'e\u2011mail'], ['-5', '−5'],
];
test('either way round, in both searches', () => {
  for (const pair of FINDS) for (const [q, t] of [pair, [pair[1], pair[0]]]) {
    const src = JSON.stringify({ a: 'zz', [t]: [t] }), want = [['key', t], ['value', t]];
    for (const m of [searchTree(parse(src).root, q), searchC(parseCompact(src), q)]) assert.deepEqual(m.map((x) => [x.kind, x.preview]).sort(), want, `${q} in ${t}`);
  }
});
test('letters of their own stay apart', () => {
  for (const [a, b] of [['й', 'и'], ['þ', 't'], ['か', 'カ'], ['mueller', 'müller'], ['ä', 'ae'], ['1,234', '1234']]) assert.notEqual(fold(a), fold(b), a);
});
test('the exact text first', () => {
  const m = searchTree(parse('["oro", "øro", "ORO"]').root, 'øro');
  assert.equal(m[0].preview, 'øro');
});
test('the table folds as the steps do: every character alone, in a word, and long mixed texts', () => {
  for (let c = 0; c < 65536; c++) { const s = 'aB' + String.fromCharCode(c) + 'Ω x'; if (fold(s) !== foldWhole(s)) assert.fail('U+' + c.toString(16)); }
  for (const s of ['𐐀𞤀x', '😀 Đ', 'Æ'.repeat(5000) + 'ß', 'é'.repeat(4095) + 'ﬃ' + 'Ж'.repeat(9000), 'ﾞ', 'ΟΔΟΣ', '']) assert.equal(fold(s), foldWhole(s));
});
// (any mix of them: the place is the longest start whose fold is no longer than the fold's place)
test('the match\'s place, over random texts', () => {
  const bits = ['a', 'B ', 'æ', 'Œ', 'ǽ', 'ß', 'đ', 'e\u0301', 'مُ', 'حَمَّ', 'أ', 'ا\u0654', 'ۓ', 'ے\u0654', '\u0640', '٣', 'ｶﾞ', 'ｶ', 'カ', 'ﾟ', '“', '–', 'ﬃ', '中', '한', 'İ', '\u064e'];
  let s = 7; const rnd = (n) => { s = (s * 1103515245 + 12345) & 0x7fffffff; return (s >> 8) % n; };
  for (let i = 0; i < 4000; i++) {
    const text = Array.from({ length: 1 + rnd(12) }, () => bits[rnd(bits.length)]).join('') + 'needle' + bits[rnd(bits.length)], sc = fuzzyScorer('needle');
    assert.notEqual(sc(text), null, text);
    const at = fold(text).indexOf('needle'); let k = 0;
    for (let j = 0; j <= text.length; j++) if (fold(text.slice(0, j)).length <= at) k = j;
    assert.equal(sc.at, k, JSON.stringify(text)); assert.equal(text.startsWith('needle', k), true, JSON.stringify(text));
  }
});

test('letters as typed before their folds; Persian heh with hamza', () => {
  const src = JSON.stringify(['ord', 'Soren', 'Søren', 'خانۀ']), first = (q) => searchTree(parse(src).root, q).map((m) => m.preview), c = (q) => searchC(parseCompact(src), q).map((m) => m.preview);
  for (const f of [first, c]) { assert.equal(f('søren')[0], 'Søren'); assert.deepEqual(f('خانه'), ['خانۀ']); }
});
