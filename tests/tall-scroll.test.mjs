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

// (a view that takes wheel and finger events, and a browser's clamp as it grows)
function live(h) {
  const f = fake(h), on = {}; f.container.addEventListener = (t, fn) => { (on[t] ||= []).push(fn); };
  f.fire = (t, e = {}) => { for (const fn of on[t] || []) fn(e); };
  f.by = (d) => { f.container.scrollTop += d; };
  return f;
}
test('the wheel moves the rows by its own pixels, both ways, to either end', () => {
  const ROW = 20, rows = 9e6, { container, spacer, fire, by } = live(840), t = tallScroll(container, spacer);
  t.size(rows * ROW); t.scrollTo(4e6 * ROW); fire('wheel');
  let was = t.top();
  for (let i = 0; i < 200; i++) { const d = i % 3 ? 100 : -100; by(d); assert.equal(t.top(), was + d); was += d; }
  const end = rows * ROW - 840;
  t.scrollTo(end - 10000);
  let n = 0; for (was = t.top(); was < end && n < 500; n++) { by(100); const at = t.top(); assert.ok(at - was <= 100 && at > was, `${was} to ${at}`); was = at; }
  assert.equal(was, end); assert.equal(n, 100);
  t.scrollTo(10000);
  for (n = 0, was = t.top(); was > 0 && n < 500; n++) { by(-100); const at = t.top(); assert.ok(was - at <= 100 && at < was); was = at; }
  assert.equal(n, 100); assert.equal(container.scrollTop, 0);
  t.reset();
});
test('after the wheel a drag of the scrollbar still goes by the ratio, to the last row', () => {
  const { container, spacer, fire, by } = live(840), t = tallScroll(container, spacer);
  t.size(180e6); fire('wheel'); by(100); t.top(); fire('pointerdown', { pointerType: 'mouse' });
  container.scrollTop = 14.9e6; assert.equal(t.top(), 14.9e6 * t.k);
  container.scrollTop = 15e6 - 1500; t.top(); container.scrollTop = 1e9; assert.equal(t.top(), 180e6 - 840);
  t.reset();
});
test('at the end, the view shorter then taller: still at the end', () => {
  const { container, spacer } = live(840), t = tallScroll(container, spacer);
  t.size(180e6); container.scrollTop = 1e9; assert.equal(t.top(), 180e6 - 840);
  for (const h of [540, 840, 1040, 440, 940]) { container.clientHeight = h; container.scrollTop = container.scrollTop; t.size(180e6); }
  assert.equal(t.top(), 180e6 - 1040); // (as below the cap: the tallest view's top)
});
test('a dense screen: the spacer within what the browser gives, the last row reached', () => {
  globalThis.devicePixelRatio = 3;
  try { const { container, spacer } = live(840), t = tallScroll(container, spacer); t.size(14e6); assert.ok(t.k > 1.3); container.scrollTop = 1e9; assert.ok(container.scrollTop <= 33554432 / 3); assert.equal(t.top(), 14e6 - 840); } finally { delete globalThis.devicePixelRatio; }
});
