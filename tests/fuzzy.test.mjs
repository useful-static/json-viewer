import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { fuzzyScore, searchTree } from '../js/fuzzy.js';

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
