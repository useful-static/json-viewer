// What the repair worker holds of a text it has answered (as held-text.test.mjs asks of the document's worker).
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('after a Repair its worker holds no document by its last regexp match', async () => {
  const got = [];
  globalThis.WorkerGlobalScope = class {}; globalThis.self = globalThis;
  globalThis.postMessage = (m) => { got.push(m); };
  await import('../js/repair-worker.js?held');
  const rows = Array.from({ length: 6000 }, (_, i) => ({ id: i, name: 'person ' + i, tags: ['a', 'b'], city: 'Oslo' }));
  await self.onmessage({ data: { id: 1, text: JSON.stringify(rows).replace('"id":3000,', '"id":3000') } });
  assert.ok(got.some((m) => m.id === 1 && m.text), 'repaired');
  assert.ok(RegExp.$_.length < 1000, `${RegExp.$_.length} characters still held`);
});

