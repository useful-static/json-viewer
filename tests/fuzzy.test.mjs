import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { fuzzyScore, searchTree, fuzzyScorer, fold, matchPreview } from '../js/fuzzy.js';

test('fuzzyScore matches subsequences and rejects non-matches', () => {
  assert.ok(fuzzyScore('abc', 'aXbXc') > 0);
  assert.equal(fuzzyScore('abc', 'acb'), null);
  assert.equal(fuzzyScore('', 'anything'), 0);
});

test('consecutive and word-start matches score higher', () => {
  assert.ok(fuzzyScore('foo', 'foobar') > fuzzyScore('foo', 'fXoXo'));
});

test('searchTree finds keys and values with paths', () => {
  const r = parse('{"name":"alice","items":[{"label":"bob"}]}');
  const m = searchTree(r.root, 'bob');
  assert.ok(m.length >= 1);
  assert.equal(m[0].kind, 'value');
  assert.deepEqual(m[0].path, [{ key: 'items' }, { index: 0 }, { key: 'label' }]);
  const k = searchTree(r.root, 'nam');
  assert.ok(k.some((x) => x.kind === 'key'));
});

test('searchTree caps results', () => {
  const big = { arr: Array.from({ length: 50 }, (_, i) => ({ hit: 'v' + i })) };
  const r = parse(JSON.stringify(big));
  const m = searchTree(r.root, 'hit', { cap: 5 });
  assert.ok(m.length <= 5);
});
test('fuzzyScore: a final sigma matches either way (toLowerCase makes it ς at a word end)', async () => {
  const { fuzzyScore } = await import('../js/fuzzy.js');
  for (const [q, t] of [['Σ', 'ΑΣ'], ['ΥΣ', 'ΟΔΥΣΣΕΥΣ'], ['σ', 'ΑΣ'], ['ς', 'σοφία']]) assert.notEqual(fuzzyScore(q, t), null, q + ' in ' + t);
});

test('a match place in a text whose fold has another length is the longest start whose fold reaches it', () => {
  const brute = (text, at) => { let k = 0; for (let i = 0; i <= text.length; i++) if (fold(text.slice(0, i)).length <= at) k = i; return k; };
  for (const [q, text] of [
    ['bello', 'Die Straße, wo der Hund namens Bello wartet'], ['hund', 'ßßßß Hund ß'], ['wartet', 'Straße\u00df Größe wartet'],
    ['bello', 'Cafe\u0301 und Bello'], ['hund', 'İstanbul İzmir Hund'], ['x', 'ẞ große ß x'], ['ss', 'ßa'], ['a', 'ßa'],
    ['hund', 'ＪＳＯＮ ß hund'], ['hund', '한글 ß 한글 hund'],
    ['b', 'a\u1100\u1161\u11a8b'], ['x', '\u0958\u0915\u093c x'], ['x', '\u09c7\u09be ß x'], ['x', '\u0f73 ß x'], ['x', '\ufb1d ß x'],
  ]) {
    const sc = fuzzyScorer(q);
    assert.notEqual(sc(text), null, text);
    const t = fold(text), at = t.indexOf(fold(q)) >= 0 ? t.indexOf(fold(q)) : null;
    if (at === null) continue;
    assert.equal(sc.at, brute(text, at), text);
  }
});

// (the 20 characters before a match as shown: NULs spelled out, CRLF as one ⏎ -- either way the match stayed out of the 120)
test('matchPreview keeps the match: hidden characters and CRLF before it', () => {
  for (const [s, at] of [['\u0000'.repeat(200) + 'needle', 200], ['x'.repeat(1000) + '\r\nneedle tail' + 'y'.repeat(300), 1002], ['line one\r\n'.repeat(20) + 'needle', 200]])
    assert.match(matchPreview(s, at), /needle/, JSON.stringify(s.slice(0, 12)));
  const ranked = ['tiMeOut', 'timeout', 'TIMEOUT'].map((k) => [k, fuzzyScorer('timeout')(k)]).sort((a, b) => b[1] - a[1]);
  assert.equal(ranked[0][0], 'timeout');
});
