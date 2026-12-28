// What the worker says after an edit is what it says of the same text read
// afresh. (Its text is held in pieces after an edit, piece-text.js, not a
// string: a string's method that a PieceText has not -- lastIndexOf, asked when
// a closing quote was taken away -- threw, and the page went on showing
// "valid" and the tree of the text before.)
import { test } from 'node:test';
import assert from 'node:assert/strict';

const waits = new Map(); let seq = 0;
globalThis.self = globalThis;
globalThis.postMessage = (m) => { const f = waits.get(m.id); if (f) { waits.delete(m.id); f(m); } };
async function worker(name) {
  await import(`../js/worker.js?${name}`);
  const h = self.onmessage;
  return (cmd, data) => new Promise((r) => { const id = ++seq; waits.set(id, r); h({ data: { id, cmd, ...data } }); });
}
const edited = await worker('edited'), fresh = await worker('fresh');

const TIMES = new Set(['id', 'ver', 'text', 'spliced', 'editMs', 'readMs', 'parseMs', 'parseSteps', 'parser', 'encoding', 'badBytes', 'bom']);
const said = (r) => JSON.stringify(r, (k, v) => (TIMES.has(k) ? undefined : v));

async function same(before, changes) {
  let after = before;
  for (const [from, to, ins] of [...changes].reverse()) after = after.slice(0, from) + ins + after.slice(to);
  await edited('parse', { text: before });
  const a = await edited('edit', { base: before.length, len: after.length, changes });
  if (a.stale) return false; // (the page sends the whole text then)
  const b = await fresh('parse', { text: after });
  assert.equal(said(a), said(b), JSON.stringify([before, changes]));
  for (const [cmd, data] of [['jsonpath', { expr: '$..*' }], ['search', { query: 'w' }]]) assert.equal(said(await edited(cmd, data)), said(await fresh(cmd, data)), `${cmd}: ${JSON.stringify([before, changes])}`);
  return true;
}

test('a closing quote taken away is a problem, not the text before', async () => {
  const t = '[\n  1,\n  "two"\n]';
  assert.equal(await same(t, [[t.indexOf('"\n'), t.indexOf('"\n') + 1, '']]), true);
  assert.equal(await same(t, [[t.indexOf('"\n'), t.indexOf('"\n') + 1, '\n']]), true);
});

test('every sign of a document taken away, doubled or replaced: as read afresh', async () => {
  for (const t of ['[\n  1,\n  "two",\n  {"a": [true, "w"]}\n]', '{\r\n\t"a": {"b": "w\\n"},\r\n\t"c": [1.5, null]\r\n}', '{"id":1,"b":"x"}\n{"id":2,"b":"w"}\n']) {
    for (let i = 0; i < t.length; i++) for (const ins of ['', t[i] + t[i], '"', '\n', '{']) await same(t, [[i, i + 1, ins]]);
    for (let i = 0; i + 6 < t.length; i += 3) await same(t, [[i, i + 1, ''], [i + 4, i + 5, '"']]);
  }
});
