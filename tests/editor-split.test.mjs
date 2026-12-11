import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitLines } from '../js/editor.js';

// sliceMs 0 + a counting yielder: every 1024 lines past the deadline yields,
// so a long text crosses many slice boundaries
const opts = () => { const o = { sliceMs: 0, yields: 0 }; o.yielder = async () => { o.yields++; }; return o; };

test('splitLines equals split(\\n) across slice boundaries', async () => {
  const cases = ['', '\n', 'a', 'a\n', '\na', 'a\n\nb\n'];
  const big = Array.from({ length: 5000 }, (_, i) => (i % 7 === 0 ? '' : `  "k${i}": ${i},`)).join('\n');
  cases.push(big, big + '\n', '\n' + big);
  for (const t of cases) {
    const o = opts();
    assert.deepEqual(await splitLines(t, () => true, o), t.split('\n'));
  }
  const o = opts();
  await splitLines(big, () => true, o);
  assert.ok(o.yields >= 4, `the big text yielded ${o.yields} times`);
});

// the editor's progressive fill: the lines before a line break as one Text,
// the rest split from after it (a leading '') and appended -- the same
// document as Text.of(split), whatever line break is the cut
test('the shown lines with the rest appended equal the whole text', async () => {
  const { Text } = await import('../vendor/codemirror.mjs');
  const big = Array.from({ length: 3000 }, (_, i) => (i % 5 === 0 ? '' : `  "k${i}": ${i},`)).join('\n');
  for (const t of ['a\nb', '\n', 'a\n', '\n\nb', big, big + '\n']) {
    for (let cut = t.indexOf('\n'); cut >= 0; cut = t.indexOf('\n', cut + 1 + (cut > 50 ? 997 : 0))) {
      const head = Text.of(t.slice(0, cut).split('\n'));
      const doc = head.append(Text.of(await splitLines(t, () => true, { ...opts(), from: cut + 1, lines: [''] })));
      assert.equal(doc.toString(), t, `cut at ${cut}`);
      assert.equal(doc.lines, t.split('\n').length, `cut at ${cut}`);
    }
  }
});

test('splitLines stops (null) when overtaken at a yield', async () => {
  const big = 'x\n'.repeat(5000);
  let live = true;
  const o = opts();
  o.yielder = async () => { live = false; };
  assert.equal(await splitLines(big, () => live, o), null);
});
