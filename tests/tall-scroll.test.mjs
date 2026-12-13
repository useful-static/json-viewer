// tall-scroll.js: rows taller than an element may be, with a scrollTop that
// holds whole pixels, as a browser's does
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tallScroll } from '../js/tall-scroll.js';

function fake(h) {
  let st = 0, max = 0;
  const spacer = { style: { set height(v) { max = parseFloat(v); } } };
  const container = { clientHeight: h, get scrollTop() { return st; }, set scrollTop(v) { st = Math.max(0, Math.min(Math.round(v), max - this.clientHeight)); } };
  return { container, spacer };
}

test('a row moved to is in view to the pixel, at any ratio', () => {
  const ROW = 24, rows = 30e6, { container, spacer } = fake(585);
  const t = tallScroll(container, spacer);
  t.size(rows * ROW);
  assert.ok(t.k > 40);
  t.scrollTo(14e6 * ROW);
  let bad = 0;
  for (let i = 0; i < 400; i++) {
    const row = 14e6 + (i % 2 ? -i : i) * 3, y = row * ROW, top = t.top();
    if (y < top) t.scrollTo(y); else if (y + ROW > top + container.clientHeight) t.scrollTo(y + ROW - container.clientHeight);
    const at = y - t.top();
    if (at < 0 || at + ROW > container.clientHeight) bad++;
  }
  assert.equal(bad, 0);
});

test('the user scrolling: the top read from scrollTop again; the last row reachable', () => {
  const ROW = 24, rows = 2e6 + 1, { container, spacer } = fake(585);
  const t = tallScroll(container, spacer);
  t.size(rows * ROW);
  t.scrollTo(1000 * ROW);
  container.scrollTop = 5e6; // (a drag of the scrollbar)
  assert.equal(t.top(), 5e6 * t.k);
  container.scrollTop = 1e9;
  assert.equal(Math.round(t.top()) + container.clientHeight, rows * ROW);
});

test('a change of ratio (a resize, rows opened) keeps the same rows at the top', () => {
  const ROW = 24, { container, spacer } = fake(724);
  const t = tallScroll(container, spacer);
  t.size(30e6 * ROW);
  t.scrollTo(14000661 * ROW);
  const before = t.top();
  container.clientHeight = 424; t.size(30e6 * ROW);
  assert.ok(Math.abs(t.top() - before) < 1, `${t.top()} vs ${before}`);
  t.size(31e6 * ROW); // (rows opened below)
  assert.ok(Math.abs(t.top() - before) < 1);
  t.size(100 * ROW); // (below the cap: k = 1)
  assert.equal(t.k, 1);
});
