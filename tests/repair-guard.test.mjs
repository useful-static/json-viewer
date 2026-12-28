// the )]}' some servers put before JSON, in a saved file: Repair takes it off and says so (a paste does by itself)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mostlyJsonLines } from '../js/yaml.js';
globalThis.self ??= globalThis; globalThis.WorkerGlobalScope = Object; globalThis.postMessage = () => {}; // (the worker's own answers)
await import('../js/repair-worker.js');
const repair = (text) => new Promise((done) => { globalThis.postMessage = done; self.postMessage = done; self.onmessage({ data: { id: 1, text } }); });

test("the )]}' guard before JSON", async () => {
  for (const g of [")]}'\n", ")]}',\n", ")]}\n\n"]) { const r = await repair(g + '{"a":1,}'); assert.deepEqual(JSON.parse(r.text), { a: 1 }, g); assert.equal(r.guard, true); assert.equal(r.text[0], '{'); }
  const r = await repair('{"a":1,}'); assert.equal(r.guard, undefined);
});
test("behind the guard, what Repair did is said as without it: its ' opened a string", async () => {
  const { note: n, ...r } = await repair(")]}'\n{\"a\":undefined, // c\n\"b\":2}"); assert.deepEqual(JSON.parse(r.text), { a: null, b: 2 }); assert.equal(n.comments, true); assert.equal(n.undef, true); assert.equal(n.cut, false);
  assert.equal((await repair(")]}'\n{\"a\":\"it's\", \"b\":2,}")).note.cut, false);
  assert.deepEqual(JSON.parse((await repair(")]}'\n\ufeff{\"a\":1,}")).text), { a: 1 });
  assert.deepEqual(JSON.parse((await repair(")]}'\n// c\n{\"a\":1,}")).text), { a: 1 });
  assert.match((await repair(")]}'\n{\"a\":1,,\"b\":2}")).error, /line 2, column 8 — perhaps the empty element \(,,\) at line 2, column 8/);
  const f = await repair("```json\n)]}'\n{\"a\":1,}\n```"); assert.deepEqual([JSON.parse(f.text), f.guard, f.fence], [{ a: 1 }, true, true]);
});
test('lines of JSON, not an array whose commas are missing one a line each', () => {
  assert.equal(mostlyJsonLines('{"a":1}\n{"a":2}\n{"b":3}'), true);
  assert.equal(mostlyJsonLines('[\n  {"a":1},\n  {"a":2},\n  {"a":3}\n'), false);
});
