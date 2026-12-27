// table-view.js with a minimal DOM stand-in: a new target always gets its rows
import { test } from 'node:test';
import assert from 'node:assert/strict';

function el(tag) {
  const e = {
    tag, style: {}, children: [], hidden: false, scrollTop: 0, scrollLeft: 0, clientHeight: 480, offsetWidth: 800, clientWidth: 800, textContent: '', title: '',
    classList: { add() {}, remove() {}, toggle() {} },
    append(...c) { e.children.push(...c); }, replaceChildren(...c) { e.children = [...c]; },
    attrs: {}, setAttribute(k, v) { e.attrs[k] = String(v); }, getAttribute(k) { return e.attrs[k] ?? null; }, removeAttribute(k) { delete e.attrs[k]; },
    addEventListener() {}, getContext: () => ({ measureText: (t) => ({ width: String(t).length * 7 }) }),
  };
  return e;
}
globalThis.document = { createElement: el, createDocumentFragment: () => el('frag'), getElementById: () => null };
const bodyOf = (c) => c.children.find((x) => x.className === 'table-body'); // (by its class: a note above it moved it)
globalThis.getComputedStyle = () => ({ font: '12px monospace' });
globalThis.requestAnimationFrame = (f) => f();
const { createTable, headerQuote, gridText } = await import('../js/table-view.js');

test('a target selected before the last one answered gets its rows', async () => {
  const pending = [];
  const query = { table: (parts) => new Promise((res) => pending.push({ parts, res })) };
  const container = el('div');
  const t = createTable(container, { query });
  const layer = bodyOf(container).children[1];
  t.setTarget([{ key: 'A' }]);
  t.setTarget([{ key: 'B' }]); // (A's first window still in flight)
  assert.deepEqual(pending.map((p) => p.parts[0].key), ['A', 'B']);
  for (const p of pending.splice(0)) p.res({ columns: ['value'], total: 3, rows: [[p.parts[0].key + '1'], [p.parts[0].key + '2'], [p.parts[0].key + '3']] });
  await new Promise((r) => setTimeout(r, 10));
  const rows = layer.children[0].children;
  assert.equal(rows.length, 3);
  assert.equal(rows[0].children[0].textContent, 'B1');
});

test('more rows than an element may be tall: the spacer stays within it', async () => {
  const query = { table: (parts, from, count) => Promise.resolve({ columns: ['value'], total: 3e6, rows: Array.from({ length: count }, (_, i) => [String(from + i)]) }) };
  const container = el('div');
  const t = createTable(container, { query });
  const spacer = bodyOf(container).children[0];
  t.setTarget([]);
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(parseFloat(spacer.style.height) <= 15e6, spacer.style.height);
});

test('header quoting: joiners and selectors that join kept, look-alike spaces told apart', () => {
  const { quoted, clashes } = headerQuote;
  for (const k of ['र‍्य', 'ل‍ا', '艹︀', '∩︀', 'Prix HT', 'می‌خواهم', '👨‍👩‍👧', '❤️']) assert.equal(quoted(k), k, k);
  assert.equal(quoted('a‍'), '"a\\u200d"');
  assert.equal(quoted('a︀'), '"a\\ufe00"');
  assert.equal(quoted('a\n\u00a0b'), '"a\n\\u00a0b"'); /* (the line break left for shownKey's ⏎, as cells show it) */
  assert.equal(quoted('a\tb'), '"a\tb"'); /* (⇥ by shownKey) */
  { const c2 = ['ab', 'a\u200db', '東京', '東\ufe01京']; const k2 = clashes(c2); assert.deepEqual(c2.map((c) => quoted(c, k2.has(c))), ['"ab"', '"a\\u200db"', '"東京"', '"東\\ufe01京"']); }
  const cols = ['a b', 'a b', 'a b', 'Prix HT'];
  const cl = clashes(cols);
  assert.deepEqual([...cl], ['a b', 'a b', 'a b']);
  assert.deepEqual(cols.map((c) => quoted(c, cl.has(c))), ['"a b"', '"a\\u00a0b"', '"a\\u2000b"', 'Prix HT']);
});

test('gridText: cells as a spreadsheet pastes them', () => {
  assert.equal(gridText([[{ text: 'id' }, { text: 'note' }], [{ text: '007' }, { text: 'a\tb\n"c"' }], [null, { text: '"q"' }], [{ text: '' }, { text: 'x "y" z' }]]), 'id\tnote\n007\t"a\tb\n""c"""\n\t"""q"""\n\tx "y" z');
});
