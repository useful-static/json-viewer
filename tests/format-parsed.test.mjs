import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { format, formatParsed } from '../js/format.js';
import { generatedDoc, fixtures, scalars } from './sample-docs.mjs';

// The oracle: formatParsed must be EXACTLY format() + parse() of its output --
// the same text, tree (ranges, line/col, values), warnings and stats.
function check(src, label) {
  const { root } = parse(src);
  for (const opts of [{ indent: 2 }, { indent: 4 }, { minify: true }]) {
    const text = format(root, opts);
    const want = { text, ...parse(text) };
    assert.deepEqual(formatParsed(root, opts), want, `${label} ${JSON.stringify(opts)}`);
  }
}

test('formatParsed equals parse(format()) on the fixtures', () => {
  for (const [f, src] of fixtures()) check(src, f);
});

test('formatParsed equals parse(format()) on a generated document', () => {
  const src = generatedDoc();
  assert.ok(parse(src).errors.some((e) => /duplicate key/.test(e.message)), 'the generated document has repeated keys');
  check(src, 'generated');
});

test('formatParsed equals parse(format()) on scalars and empties', () => {
  for (const s of scalars) check(s, s);
});

test('formatParsed declines a tree with an error node', () => {
  assert.equal(formatParsed(parse('[1, NaN]').root), null);
});
