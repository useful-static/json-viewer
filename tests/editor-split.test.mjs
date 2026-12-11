import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitText } from '../js/editor.js';

const { Text } = await import('../vendor/codemirror.mjs');

// sliceMs 0 + a counting yielder: every chunk past the deadline yields, so a
// long text with small chunks crosses many chunk and slice boundaries
const opts = (chunk) => { const o = { sliceMs: 0, yields: 0, chunk }; o.yielder = async () => { o.yields++; }; return o; };
const same = (doc, t, what) => {
  assert.equal(doc.toString(), t, what);
  assert.equal(doc.lines, t.split('\n').length, what);
  assert.deepEqual(doc.toJSON(), t.split('\n'), what);
};

const big = Array.from({ length: 5000 }, (_, i) => (i % 7 === 0 ? '' : `  "k${i}": ${i},`)).join('\n');

test('splitText equals Text.of(split(\\n)) across chunk boundaries', async () => {
  const cases = ['', '\n', 'a', 'a\n', '\na', 'a\n\nb\n', big, big + '\n', '\n' + big, '\n'.repeat(300)];
  for (const t of cases) {
    for (const chunk of [1, 2, 3, 64, 4096]) same(await splitText(Text, t, () => true, opts(chunk)), t, `chunk ${chunk}, ${t.length} chars`);
  }
  const o = opts(64);
  await splitText(Text, big, () => true, o);
  assert.ok(o.yields >= 4, `the big text yielded ${o.yields} times`);
});

// the editor's progressive fill: the lines before a line break as one Text,
// the rest split from after it and appended -- the same document as
// Text.of(split), whatever line break is the cut
test('the shown lines with the rest appended equal the whole text', async () => {
  const mid = Array.from({ length: 3000 }, (_, i) => (i % 5 === 0 ? '' : `  "k${i}": ${i},`)).join('\n');
  for (const t of ['a\nb', '\n', 'a\n', '\n\nb', mid, mid + '\n']) {
    for (let cut = t.indexOf('\n'); cut >= 0; cut = t.indexOf('\n', cut + 1 + (cut > 50 ? 997 : 0))) {
      const head = Text.of(t.slice(0, cut).split('\n'));
      for (const chunk of [1, 2, 100]) same(await splitText(Text, t, () => true, { ...opts(chunk), from: cut + 1, head }), t, `cut at ${cut}, chunk ${chunk}`);
    }
  }
});

test('a line lookup in the appended tree finds every line', async () => {
  const doc = await splitText(Text, big, () => true, opts(37));
  const lines = big.split('\n');
  for (let n = 1; n <= lines.length; n += 13) assert.equal(doc.line(n).text, lines[n - 1], `line ${n}`);
});

test('splitText stops (null) when overtaken at a yield', async () => {
  let live = true;
  const o = opts(64);
  o.yielder = async () => { live = false; };
  assert.equal(await splitText(Text, 'x\n'.repeat(5000), () => live, o), null);
});
