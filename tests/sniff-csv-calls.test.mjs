// Calls one a line, each with a comma, are no table; tables near them are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCsv } from '../js/csv-import.js';

test('calls one a line are no table', () => {
  for (const t of [
    'plot(x, y)\nplot(a, b)\n',
    'printf("%d, %d", a, b);\nprintf("%d, %d", c, d);\n',
    '@app.get("/a", tags=["x"])\n@app.get("/b", tags=["y"])\n',
    "it('adds', () => {\nit('subs', () => {\n",
  ]) assert.equal(looksLikeCsv(t), false, t);
});

test('tables near them still are', () => {
  for (const t of [
    'id,comment\n1,This is fine and I like it.\n2,Not so good.\n',
    'Name, Note\nAnn, She is nice.\nBob, He is not.\n',
    'function,calls\nmain(),3\nfoo(),7\n',
    // (rows that end as sentences do: three lines of prose look the same)
    'Cupertino, Apple Inc.\nMountain View, Google Inc.\nOslo, Foo Ltd.\n',
    'Smith, John A.\nJones, Mary B.\nLee, Ann C.\n',
    'price (net),qty\nf(x),3\n',
    'Name, Place of birth approx.\nAnn, Oslo\nBob, Rome\n',
    'Lee, Ann\nRay, Bob\nFox, Cid\n',
    'point,label\n(1;2),a\n(3;4),b\n',
    'City, Avg. temp. max.\nOslo, 5\nRome, 15\n',
  ]) assert.equal(looksLikeCsv(t), true, t);
  const t0 = performance.now(); looksLikeCsv(('x'.repeat(200000) + '(,1\n').repeat(3));
  assert.ok(performance.now() - t0 < 3000);
});

