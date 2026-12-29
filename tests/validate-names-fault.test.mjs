// A schema broken in a way the validator does not name: said in words that name it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runValidate } from '../js/validate-worker.js';

test('a definition named "$id"', async () => {
  await assert.rejects(runValidate('{"$defs":{"$id":{"type":"string"},"a":{"type":"number"}},"properties":{"x":{"$ref":"#/$defs/a"}}}', { x: 1 }), /a definition named "\$id": give it another name/);
  await assert.rejects(runValidate('{"$defs":{"a":{"type":"number"}},"dependentSchemas":{"$id":{"type":"object"}},"properties":{"x":{"$ref":"#/$defs/a"},"y":{"$ref":"#/dependentSchemas/$id"}}}', { x: 1 }), /under "dependentSchemas": say it with "if"/);
  assert.equal((await runValidate('{"if":{"required":["$id"]},"then":{"required":["b"]}}', { $id: 1 })).valid, false);
});
test('an "$id" that is no text; a "$dynamicRef" to an anchor that is not there', async () => {
  await assert.rejects(runValidate('{"$id":5}', 1), /"\$id" must be a string; it is 5/);
  await assert.rejects(runValidate('{"properties":{"a":{"$id":null}}}', {}), /"\$id" must be a string; it is null/);
  await assert.rejects(runValidate('{"$dynamicRef":"#n"}', 1), /"#n" is not in the schema/);
  await assert.rejects(runValidate('{"properties":{"a":{"$dynamicRef":"#n"}}}', { a: 1 }), /"#n" is not in the schema/);
  assert.equal((await runValidate('{"properties":{"$id":{"type":"number"}},"const":{"$id":5}}', { $id: 5 })).valid, true); // (a property's name, a value: no keyword)
  assert.equal((await runValidate('{"$dynamicAnchor":"n","type":"object","additionalProperties":{"$dynamicRef":"#n"}}', { a: {} })).valid, true);
  assert.equal((await runValidate('{"$dynamicAnchor":"n","type":"object","additionalProperties":{"$dynamicRef":"#n"}}', { a: 1 })).valid, false);
});
