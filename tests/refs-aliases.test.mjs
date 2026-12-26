// "$ref" beside a subschema's "$id", and "$ref" to the root's "$anchor" (2020-12); a YAML alias bomb refused before it is written out
import test from 'node:test';
import assert from 'node:assert/strict';
import * as Y from '../vendor/yaml.mjs';
import { yamlDocument } from '../js/yaml.js';
import { runValidate } from '../js/validate-worker.js';

const bomb = (levels, wide) => { let t = 'a0: &a0 ["lol", "lol"]\n'; for (let i = 1; i <= levels; i++) t += `a${i}: &a${i} [${Array(wide).fill('*a' + (i - 1)).join(', ')}]\n`; return t; };
test('a YAML alias bomb is refused at once', () => {
  const t0 = performance.now();
  assert.throws(() => yamlDocument(Y, bomb(9, 9), 100 * 1048576, {}), /too large/);
  assert.ok(performance.now() - t0 < 1000);
});
test('... with any line end, a tab after the anchor, anchors over blocks', () => {
  for (const e of ['\n', '\r\n', '\r']) for (const tab of ['', '\t']) {
    let t = `a0: &a0${tab}${e}  - lol${e}`; for (let i = 0; i < 9; i++) t += `a${i + 1}: &a${i + 1}${tab}${e}` + `  - *a${i}${e}`.repeat(9);
    const t0 = performance.now(); assert.throws(() => yamlDocument(Y, t, 100 * 1048576, {}), /too large/); assert.ok(performance.now() - t0 < 1000);
  }
});
test('aliases that fit are read as before', () => {
  const r = yamlDocument(Y, bomb(3, 4), 100 * 1048576, {}); assert.ok(r);
  let t = 'base: &b {x: 1, y: [1, 2, 3]}\nlist:\n'; for (let i = 0; i < 5000; i++) t += '  - *b\n';
  assert.ok(yamlDocument(Y, t, 100 * 1048576, {}));
});

const valid = async (s, d) => (await runValidate(JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...s }), d)).valid;
test('"$ref" beside a subschema\'s "$id", and to the root\'s "$anchor"', async () => {
  const beside = { properties: { a: { $id: 'https://example.com/a', $ref: '#/$defs/n', $defs: { n: { type: 'number' } } } } };
  assert.equal(await valid(beside, { a: 1 }), true);
  assert.equal(await valid(beside, { a: 'x' }), false);
  // (read against the new "$id": the root's own $defs are not it)
  const two = { $defs: { n: { type: 'string' } }, properties: { a: { $id: 'https://example.com/a', $ref: '#/$defs/n', allOf: [{ minimum: 3 }], $defs: { n: { type: 'number' } } } } };
  assert.equal(await valid(two, { a: 4 }), true);
  assert.equal(await valid(two, { a: 2 }), false);
  assert.equal(await valid(two, { a: 'x' }), false);
  const root = { $anchor: 'top', type: ['object', 'number'], properties: { next: { $ref: '#top' } } };
  assert.equal(await valid(root, { next: { next: 1 } }), true);
  assert.equal(await valid(root, { next: { next: 'x' } }), false);
  await assert.rejects(valid({ properties: { a: { $ref: '#nowhere' } } }, { a: 1 }), /no "\$anchor" by that name/);
});
