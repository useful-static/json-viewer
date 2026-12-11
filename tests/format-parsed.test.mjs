import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse } from '../js/json-parse.js';
import { format, formatParsed } from '../js/format.js';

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

// a generated document: every value kind, unicode and escapes in keys and
// values, lone surrogates, big and odd numbers, empty containers, repeated
// keys at several depths, and deep nesting
function generated() {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const strs = ['', 'a', 'é', '漢字', '😀', 'tab\tnl\nq"bs\\', '\u0000\u001f', '\ud800', 'x\udfffy', '</script>'];
  const nums = ['0', '-0', '1e400', '12345678901234567890123', '-1.5E-7', '3.14'];
  const val = (d) => {
    const k = d > 5 ? rnd(4) : rnd(7);
    if (k === 0) return JSON.stringify(strs[rnd(strs.length)]);
    if (k === 1) return nums[rnd(nums.length)];
    if (k === 2) return ['true', 'false', 'null'][rnd(3)];
    if (k === 3) return rnd(2) ? '[]' : '{}';
    if (k === 4 || k === 5) return '[' + Array.from({ length: 1 + rnd(4) }, () => val(d + 1)).join(',') + ']';
    // objects reuse a few keys, so repeats (duplicate-key warnings) appear
    return '{' + Array.from({ length: 1 + rnd(5) }, () => `${JSON.stringify(strs[rnd(5)])}:${val(d + 1)}`).join(', ') + '}';
  };
  const deep = '['.repeat(60) + '1' + ']'.repeat(60);
  return `{"doc": [${Array.from({ length: 200 }, () => val(0)).join(',\n')}], "deep": ${deep}, "doc": 1}`;
}

test('formatParsed equals parse(format()) on the fixtures', () => {
  for (const f of ['sample.json', 'array-sample.json']) check(readFileSync(new URL(f, import.meta.url), 'utf8'), f);
});

test('formatParsed equals parse(format()) on a generated document', () => {
  const src = generated();
  assert.ok(parse(src).errors.some((e) => /duplicate key/.test(e.message)), 'the generated document has repeated keys');
  check(src, 'generated');
});

test('formatParsed equals parse(format()) on scalars and empties', () => {
  for (const s of ['1', '"x"', 'null', 'true', '[]', '{}', '[[]]', '{"a":{}}', '{"":""}']) check(s, s);
});

test('formatParsed declines a tree with an error node', () => {
  assert.equal(formatParsed(parse('[1, NaN]').root), null);
});
