// Ctrl+A in the table, then Ctrl+C: its cells, not the page (table-view.js, a minimal DOM stand-in)
import { test } from 'node:test';
import assert from 'node:assert/strict';

function el(tag) {
  const e = {
    tag, style: {}, children: [], on: {}, hidden: false, scrollTop: 0, scrollLeft: 0, clientHeight: 480, offsetWidth: 800, clientWidth: 800, textContent: '', title: '',
    classList: { add() {}, remove() {}, toggle() {} }, contains: () => false,
    append(...c) { e.children.push(...c); }, replaceChildren(...c) { e.children = c.flatMap((x) => (x.tag === 'frag' ? x.children : [x])); },
    attrs: {}, setAttribute(k, v) { e.attrs[k] = String(v); }, getAttribute(k) { return e.attrs[k] ?? null; }, removeAttribute(k) { delete e.attrs[k]; },
    addEventListener(t, f) { (e.on[t] = e.on[t] || []).push(f); }, getContext: () => ({ measureText: (t) => ({ width: String(t).length * 7 }) }),
  };
  return e;
}
globalThis.document = { createElement: el, createDocumentFragment: () => el('frag'), getElementById: () => null };
globalThis.getComputedStyle = () => ({ font: '12px monospace' });
globalThis.requestAnimationFrame = (f) => f();
let cleared = 0;
globalThis.getSelection = () => ({ isCollapsed: true, rangeCount: 0, removeAllRanges() { cleared++; } });
const { createTable } = await import('../js/table-view.js');

test('Ctrl+A, Ctrl+C: every cell as a grid; past 1,500 cells the first rows, and of how many', async () => {
  for (const [total, rows] of [[3, 3], [5000, 750]]) {
    const query = { table: (p, from, count) => Promise.resolve({ columns: ['id', 'n'], total, rows: Array.from({ length: Math.min(count, total - from) }, (_, i) => [String(from + i), 'x']) }) };
    const container = el('div'), blocks = [];
    const t = createTable(container, { query, onCopyBlock: (r, cut) => blocks.push([r, cut]) });
    t.setTarget([]); await new Promise((r) => setTimeout(r, 10));
    const mac = /Mac|iPhone|iPad/.test((globalThis.navigator && navigator.platform) || '');
    let stopped = 0, text = null; cleared = 0;
    for (const f of container.on.keydown) f({ key: 'a', code: 'KeyA', ctrlKey: !mac, metaKey: mac, preventDefault() { stopped++; } });
    assert.equal(stopped, 1); assert.equal(cleared, 1);
    for (const f of container.on.copy) f({ preventDefault() { stopped++; }, clipboardData: { setData: (_, s) => { text = s; } } });
    assert.equal(stopped, 2); assert.equal(blocks.length, 1);
    assert.deepEqual({ rows: blocks[0][1].rows, of: blocks[0][1].of, cols: blocks[0][1].cols }, { rows, of: total, cols: 2 });
    assert.equal((await blocks[0][0]).length, rows);
    assert.ok(text.startsWith('0\tx\n1\tx'));
  }
});
