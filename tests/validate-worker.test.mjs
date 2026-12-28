import { test } from 'node:test';
import assert from 'node:assert/strict';
import { multipleOfExact, runValidate } from '../js/validate-worker.js';

test('if and then beside patternProperties, the branch taken and not', async () => {
  const S = { if: { required: ['k'] }, then: { properties: { k: { type: 'string' } } }, patternProperties: { '^x-': { type: 'number' } } };
  for (const more of [{}, { unevaluatedProperties: false }]) for (const [doc, want] of [[{ 'x-a': 1 }, true], [{ 'x-a': 'no' }, false], [{ k: 'a', 'x-a': 1 }, true], [{ k: 1, 'x-a': 1 }, false]]) {
    assert.equal((await runValidate(JSON.stringify({ ...S, ...more }), doc)).valid, want, JSON.stringify([more, doc]));
  }
});
test('a pattern with "\\-" or "\\_" outside brackets is read; a wrong one is still refused', async () => {
  const v = async (pattern, d) => (await runValidate(JSON.stringify({ pattern }), d)).valid;
  assert.deepEqual([await v('^\\d{3}\\-\\d{4}$', '123-4567'), await v('^\\d{3}\\-\\d{4}$', '1234567'), await v('^[\\w\\-\\_]+\\@x$', 'a-b_c@x'), await v('^a\\\\-b$', 'a\\-b')], [true, false, true, true]);
  await assert.rejects(v('^\\-[a', 'a'), /not a regular expression/);
});
test('choices told apart by a number are compared as const compares them', async () => {
  const s = { oneOf: [{ properties: { v: { const: 1 }, a: { type: 'string' } } }, { properties: { v: { const: 2 } }, required: ['z'] }] };
  assert.equal((await runValidate(JSON.stringify(s), { v: 1, a: 5 })).valid, false); assert.equal((await runValidate(JSON.stringify(s), { v: 1, a: 'x' })).valid, true);
});
test('a "$ref" to the 2020-12 schema through another "$ref"', async () => {
  const s = JSON.stringify({ items: { $ref: '#/$defs/s' }, $defs: { s: { $ref: 'https://json-schema.org/draft/2020-12/schema' } } });
  assert.equal((await runValidate(s, [{ type: 'object', properties: { a: { type: 'string' } } }])).valid, true);
  assert.equal((await runValidate(s, [{ type: 5 }])).valid, false);
});
test('the nearest choice is one of the value\'s own type; exclusiveMinimum: false; an escaped comma is no count', async () => {
  const first = async (s, d) => (await runValidate(JSON.stringify(s), d)).errors[0].message;
  assert.match(await first({ anyOf: [{ type: 'object', required: ['id'] }, { anyOf: [{ type: 'string' }, { type: 'null' }] }] }, {}), /'id'/);
  assert.match(await first({ anyOf: [{ type: 'object', required: ['a', 'b'] }, { enum: ['auto'] }] }, {}), /'a'/);
  await assert.rejects(runValidate('{"minimum":5,"exclusiveMinimum":false}', 1), /asks nothing: leave it out/);
  await assert.rejects(runValidate(JSON.stringify({ pattern: '^a{1\\,2}$' }), 'aa'), /not a regular expression/);
});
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

test('unevaluatedProperties: what every branch evaluated counts, an if that holds and not one that fails', async () => {
  const v = async (s, d) => (await runValidate(JSON.stringify(s), d)).valid;
  const s = { $ref: '#/$defs/base', oneOf: [{ properties: { card: {} }, required: ['card'] }, { properties: { iban: {} }, required: ['iban'] }], unevaluatedProperties: false, $defs: { base: { properties: { id: {} } } } };
  assert.deepEqual([await v(s, { id: 1, iban: 2 }), await v(s, { id: 1, card: 2 }), await v(s, { id: 1, iban: 2, x: 3 }), await v(s, { id: 1, constructor: 1, iban: 2 })], [true, true, false, false]);
  const f = { if: { properties: { kind: { const: 'a' } }, required: ['kind'] }, else: { properties: { x: {} } }, unevaluatedProperties: false };
  assert.deepEqual([await v(f, { kind: 'b', x: 1 }), await v(f, { kind: 'a' }), await v(f, { x: 1 })], [false, true, true]);
});
test('nullable is no keyword; members named as an object\'s own compare as any', async () => {
  const r = await runValidate('{"properties":{"name":{"type":"string","nullable":true}}}', { name: null });
  assert.equal(r.valid, false); assert.equal(r.nullable, true); assert.deepEqual(r.unknown, []);
  const far = await runValidate('{"$ref":"#/components/a","components":{"a":{"type":"string","nullable":true}}}', null);
  assert.equal(far.nullable, true); assert.deepEqual(far.unknown, ['components']);
  const order = await runValidate('{"enum":["x"],"anyOf":[{"type":"number"},{"type":"null"}]}', 'q');
  assert.match(order.errors[0].message, /^must be one of/);
  const v = async (s, d) => (await runValidate(s, d)).valid;
  assert.equal(await v('{"uniqueItems":true}', [{ constructor: { a: 1 } }, { constructor: { a: 1 } }]), false);
  assert.equal(await v('{"uniqueItems":true}', [{ toString: 1 }, { toString: 2 }]), true);
  assert.equal(await v('{"const":{"constructor":{"a":1}}}', { constructor: { a: 1 } }), true);
  assert.equal(await v('{"enum":[1,{"b":2,"a":1}]}', { a: 1, b: 2 }), true);
});
test('unevaluatedItems beside a branch whose items holds', async () => {
  const v = async (s, d) => (await runValidate(JSON.stringify(s), d)).valid, int = { items: { type: 'integer' } };
  for (const s of [{ anyOf: [int, { type: 'object' }] }, { oneOf: [int, { type: 'object' }] }, { if: int }, { if: { minItems: 1 }, then: int }]) {
    assert.deepEqual([await v({ ...s, unevaluatedItems: false }, [1, 2]), await v({ ...s, unevaluatedItems: { type: 'string' } }, [1, 2, 3])], [true, true], JSON.stringify(s));
  }
  assert.equal(await v({ anyOf: [{ prefixItems: [true] }, { items: { type: 'integer' } }], unevaluatedItems: false }, ['a', 2]), false);
});
test('contains evaluates the items it matches, and those alone', async () => {
  const c = { contains: { type: 'number' } }, v = async (s, d) => (await runValidate(JSON.stringify({ unevaluatedItems: false, ...s }), d)).valid;
  for (const s of [c, { anyOf: [c] }, { allOf: [c] }, { $ref: '#/$defs/c', $defs: { c } }, { if: c }, { oneOf: [{ anyOf: [c] }, { type: 'object' }] }]) assert.deepEqual([await v(s, [2, 'a']), await v(s, [2, 3]), await v(s, ['a', 2])], [false, true, false], JSON.stringify(s));
  assert.deepEqual([await v({ contains: true }, [1]), await v({ ...c, minContains: 0 }, [1]), await v({ ...c, minContains: 0 }, ['a']), await v({ ...c, maxContains: 1 }, [1, 2]), await v({ ...c, prefixItems: [true] }, ['a', 2]), await v({ ...c, unevaluatedItems: { type: 'string' } }, [1, 'a']), await v({ ...c, unevaluatedItems: { type: 'string' } }, [1, null])], [true, true, false, false, true, true, false]);
});
test('contains: a property with the name an item is kept by', async () => {
  for (const k of ['\u0000#0', '\u0000##0', '\u0000#']) for (const o of [{}, { 'x\u0000#': 1 }]) {
    const r = await runValidate(JSON.stringify({ allOf: [{ properties: { [k]: true } }], dependentSchemas: {}, unevaluatedItems: false, $defs: { x: { contains: true, default: o } } }), [[]]);
    assert.equal(r.valid, false, JSON.stringify(k));
  }
});
test('contains beside additionalProperties, over objects and lists; two million items past the match', async () => {
  const v = async (s, d) => { const r = await runValidate(JSON.stringify(s), d); return r.unchecked ? 'unchecked' : r.valid; };
  const s = { items: { allOf: [{ additionalProperties: false }], contains: { type: 'number' }, unevaluatedItems: false } };
  assert.deepEqual([await v(s, [{}, [2]]), await v(s, [[2], {}]), await v(s, [{}, [2, 'a']]), await v(s, [{ a: 1 }, [2]])], [true, true, false, false]);
  assert.equal(await v({ contains: { type: 'string' }, unevaluatedItems: { type: 'number' } }, ['a', ...Array(2100000).fill(0)]), true);
});
test('a union on a key name: the nearest choice is one of a text', async () => {
  assert.match((await runValidate(JSON.stringify({ propertyNames: { anyOf: [{ enum: ['name', 'version'] }, { type: 'string', pattern: '^x-' }] } }), { nam: 1 })).errors[0].message, /must be one of/);
});
test('$dynamicRef to a name one $dynamicAnchor has is a $ref; with two, said as read in part', async () => {
  const v = async (s, d) => { const r = await runValidate(JSON.stringify(s), d); return [r.valid, r.dyn]; }, n = { $dynamicAnchor: 'n', type: 'integer' };
  assert.deepEqual([await v({ $dynamicRef: '#n', $defs: { n } }, 1), await v({ $dynamicRef: '#n', $defs: { n } }, 'a')], [[true, false], [false, false]]);
  assert.deepEqual(await v({ properties: { a: { $dynamicRef: '#n' } }, $defs: { n } }, { a: 'a' }), [false, false]);
  const tree = { $dynamicAnchor: 'node', properties: { v: { type: 'integer' }, kids: { items: { $dynamicRef: '#node' } } } };
  assert.deepEqual([await v(tree, { kids: [{ kids: [{ v: 1 }] }] }), await v(tree, { kids: [{ kids: [{ v: 'a' }] }] })], [[true, false], [false, false]]);
  assert.equal((await v({ $id: 'https://example.com/a', $ref: 'b', $defs: { i: { $dynamicAnchor: 'n', type: 'integer' }, b: { $id: 'b', items: { $dynamicRef: '#n' }, $defs: { d: { $dynamicAnchor: 'n' } } } } }, [1]))[1], true);
});
test('a mistake beside a wrong type is said by its place in the schema', async () => {
  await assert.rejects(runValidate('{"properties":{"a":{"type":"str"},"b":{"required":true}}}', {}), (e) => /"type": "str" is no type/.test(e.message) && /; at properties\/b\/required, must be array/.test(e.message) && !/data\//.test(e.message));
});
test('oneOf and anyOf: what the nearest choice misses is listed first', async () => {
  const o = (kind, more, required) => ({ type: 'object', properties: { kind: { const: kind }, ...more }, required: ['kind', ...required], additionalProperties: false });
  const kinds = [o('circle', { r: { type: 'number' } }, ['r']), o('square', { side: { type: 'number' }, color: { enum: ['red', 'blue'] } }, ['side'])];
  const s = { items: { oneOf: [...kinds, o('group', { items: { items: { anyOf: kinds } } }, ['items'])] } };
  const e = async (d) => (await runValidate(JSON.stringify(s), d)).errors;
  const a = await e([{ kind: 'square', side: 1, color: 'green' }]);
  assert.deepEqual([a[0].path, a[1].path], ['/0/color', '/0']); assert.match(a[0].message, /it is "green"/); assert.match(a[1].message, /choice 2 comes nearest/);
  assert.equal((await e([{ kind: 'group', items: [{ kind: 'circle', r: '1' }] }]))[0].path, '/0/items/0/r');
  const both = (await runValidate('{"oneOf":[{"type":"string"},{"type":"integer"},{"minimum":1}]}', 5)).errors;
  assert.match(both[0].message, /matches choices 2 and 3/);
});
test('"required": true and draft-04\'s exclusiveMinimum: true are said with what 2020-12 writes', async () => {
  await assert.rejects(runValidate('{"properties":{"a":{"required":true}}}', {}), /at properties\/a\/required, must be array — "required" is a list of names/);
  await assert.rejects(runValidate('{"minimum":5,"exclusiveMinimum":true}', 1), /must be number — "exclusiveMinimum": true is draft-04.*"exclusiveMinimum": 5, in place/);
});
test('a union of kinds with children: a choice of another kind is not gone into', async () => {
  const kinds = ['doc', 'section', 'paragraph', 'list', 'item', 'quote', 'table', 'row'];
  const s = JSON.stringify({ $ref: '#/$defs/block', $defs: { block: { oneOf: kinds.map((k) => ({ $ref: '#/$defs/' + k })) }, ...Object.fromEntries(kinds.map((k) => [k, { type: 'object', properties: { type: { const: k }, text: { type: 'string' }, children: { type: 'array', items: { $ref: '#/$defs/block' } } }, required: ['type'], additionalProperties: false }])) } });
  const nest = (d, text) => { let v = { type: 'item', text }; for (let i = 0; i < d; i++) v = { type: 'list', children: [v] }; return v; };
  const t = Date.now(); assert.equal((await runValidate(s, nest(100, 'x'))).valid, true); assert.ok(Date.now() - t < 3000);
  const r = await runValidate(s, nest(30, 5)); assert.equal(r.valid, false); assert.equal(r.errors[0].path, '/children/0'.repeat(30) + '/text');
  assert.equal((await runValidate(s, { type: 'lst' })).valid, false); assert.equal((await runValidate(s, 5)).valid, false); assert.equal((await runValidate(s, {})).valid, false);
});
test('patternProperties and unevaluatedProperties beside a $ref that fails: its errors, not a TypeError', async () => {
  const s = { $ref: '#/$defs/a', patternProperties: { '^x-': { type: 'number' } }, unevaluatedProperties: false, $defs: { a: { oneOf: [{ properties: { k: { $ref: '#/$defs/s' } }, required: ['k'] }, { required: ['z'] }] }, s: { type: 'string' } } };
  for (const [d, want] of [[{ 'x-a': 1 }, false], [{ k: 5, 'x-a': 1 }, false], [{ k: 'a', 'x-a': 1 }, true], [{ k: 'a', 'x-a': 1, q: 1 }, false]]) assert.equal((await runValidate(JSON.stringify(s), d)).valid, want, JSON.stringify(d));
});
test('errors of a recursive schema joined in linear time, all of them', async () => {
  const s = JSON.stringify({ $ref: '#/$defs/e', $defs: { e: { anyOf: [{ type: 'number' }, { type: 'array', items: { $ref: '#/$defs/e' } }, { type: 'object', additionalProperties: { $ref: '#/$defs/e' } }] } } });
  const t = Date.now(), r = await runValidate(s, Array.from({ length: 20000 }, (_, i) => ({ a: i, b: ['s'] })));
  assert.equal(r.total, 200003); assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
});
test('prefixItems of a shorter list under if and not: the keywords after it are still checked', async () => {
  const v = async (s, d) => (await runValidate(JSON.stringify(s), d)).valid, p = { prefixItems: [{ type: 'integer' }], contains: { type: 'string' } };
  assert.deepEqual([await v({ if: p, then: false }, []), await v({ not: p }, []), await v({ not: p }, [1]), await v({ not: p }, [1, 'a']), await v({ not: p }, ['a'])], [true, true, true, false, true]);
  assert.equal(await v({ items: { not: p } }, [['a'], [], [1]]), true);
});
