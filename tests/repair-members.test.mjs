// Repair of members copied without their braces (js/json-around.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairAround, jsonAround } from '../js/json-around.js';

test('repairAround: members without their braces get them; nothing else does', () => {
  for (const [t, v] of [['"a": 1,\n"b": 2', { a: 1, b: 2 }], ['  "s": {\n    "t": "x"\n  },\n', { s: { t: 'x' } }], ['"a": 1\n}', { a: 1 }], ['"a": 1, "b": [2]', { a: 1, b: [2] }]]) { const r = repairAround(t, () => ({ error: 'x' })); assert.deepEqual(JSON.parse(r.text), v, t); assert.match(r.did[0], /lacked/); assert.equal(jsonAround(t), null, t); }
  for (const t of ['"a": 1\n"b": 2', '"a": x\n"b": [', '"a", "b"', '"a: 1"']) assert.ok(repairAround(t, (s) => ({ text: '{}' })).error, t);
});
