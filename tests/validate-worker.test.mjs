import { test } from 'node:test';
import assert from 'node:assert/strict';
import { multipleOfExact, runValidate } from '../js/validate-worker.js';

test('multipleOf is exact by the numbers\' decimals, not a double\'s remainder or a 12-digit tolerance', () => {
  // (the JSON Schema Test Suite's and python-jsonschema's verdicts)
  assert.equal(multipleOfExact(3.0000000000001, 1), false);
  assert.equal(multipleOfExact(1e-13, 1), false);
  assert.equal(multipleOfExact(1e308, 0.123456789), false);
  assert.equal(multipleOfExact(0.00751, 0.0001), false);
  assert.equal(multipleOfExact(0.3, 0.1), true);
  assert.equal(multipleOfExact(0.0075, 0.0001), true);
  assert.equal(multipleOfExact(19.99, 0.01), true);
  assert.equal(multipleOfExact(4.5, 1.5), true);
  assert.equal(multipleOfExact(1e308, 0.5), true);
  assert.equal(multipleOfExact(-6, 3), true);
});

test('schema dialects and places: OpenAPI 3.1 read as 2020-12, an embedded draft-07 resource refused, Ajv\'s "data" said as the schema\'s place', async () => {
  const r = await runValidate(JSON.stringify({ $schema: 'https://spec.openapis.org/oas/3.1/dialect/base', type: 'string' }), 5);
  assert.equal(r.valid, false);
  await assert.rejects(runValidate(JSON.stringify({ $defs: { x: { $id: 'https://example.com/x', $schema: 'http://json-schema.org/draft-07/schema#', type: 'string' } }, properties: { a: { $ref: 'https://example.com/x' } } }), { a: 1 }), /"https:\/\/example\.com\/x" is draft-07/);
  await assert.rejects(runValidate('{"minimum":"a"}', 1), /^Error: schema is invalid: at minimum, must be number/);
  await assert.rejects(runValidate('{"properties":{"a b":{"minimum":"a"}}}', 1), /at properties\/a b\/minimum, must be number/);
});

test('embedded resources: only another known draft refused; "definitions" not walked; a key with " must " kept whole', async () => {
  assert.equal((await runValidate(JSON.stringify({ $defs: { x: { $id: 'https://example.com/x', $schema: 'https://example.com/meta' } } }), 1)).valid, true);
  assert.equal((await runValidate(JSON.stringify({ definitions: { x: { $id: 'https://example.com/x', $schema: 'http://json-schema.org/draft-07/schema#' } } }), 1)).valid, true);
  await assert.rejects(runValidate(JSON.stringify({ $defs: { x: { $id: 'https://example.com/x', $schema: 'https://json-schema.org/draft/2019-09/schema' } } }), 1), /is draft 2019-09/);
  await assert.rejects(runValidate('{"properties":{"a must b":{"minimum":"a"}}}', 1), /at properties\/a must b\/minimum, must be number/);
});

test('a draft-07 resource a $ref reaches under "definitions" is refused; a key with ", data" kept whole', async () => {
  await assert.rejects(runValidate(JSON.stringify({ $ref: '#/definitions/x', definitions: { x: { $id: 'https://example.com/x', $schema: 'http://json-schema.org/draft-07/schema#', allOf: [{ $ref: '#/definitions/y' }], definitions: { y: { $ref: '#/definitions/z', minimum: 5 }, z: {} } } } }), 1), /is draft-07/);
  await assert.rejects(runValidate('{"properties":{"x, data":{"minimum":"a"}}}', 1), /at properties\/"x, data"\/minimum, must be number/);
});
