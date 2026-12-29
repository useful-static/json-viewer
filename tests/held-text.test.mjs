// What a worker holds of a document it has let go: the engine keeps the text
// of the last regexp that matched (RegExp.$_), however large.
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('after a command the worker holds no document by its last regexp match', async () => {
  const got = [];
  globalThis.WorkerGlobalScope = class {}; globalThis.self = globalThis;
  globalThis.postMessage = (m) => { got.push(m); };
  await import('../js/worker.js?held');
  const run = async (id, text) => {
    self.onmessage({ data: { id, cmd: 'parse', text } });
    for (let i = 0; i < 400 && !got.some((m) => m.id === id); i++) await new Promise((r) => { setTimeout(r, 10); });
    assert.ok(got.some((m) => m.id === id), 'parsed');
    await new Promise((r) => { setTimeout(r, 20); });
  };
  await run(1, '{"a":1}');
  const text = '[' + '{"name":"held"},'.repeat(4000) + '1]';
  assert.ok(/^/.test(text)); // (as a look at a whole document's start does)
  await run(2, '{"a":1}');
  assert.ok(RegExp.$_.length < 1000, `${RegExp.$_.length} characters still held`);
});
