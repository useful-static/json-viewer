import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parsePath } from '../js/path.js';
import { detectKind, previewLabel } from '../js/preview.js';
import { inferDocumentSchema, inferSchema, mergeSchemas, refFanOut, REF_FANOUT } from '../js/schema.js';
import { relatedValues } from '../js/census.js';
import { toCSV, csvCell } from '../js/csv.js';

// -- preview ---------------------------------------------------------------
test('detectKind classifies strings', () => {
  assert.equal(detectKind('https://x.com/a.png').kind, 'image');
  assert.equal(detectKind('data:image/png;base64,AAAA').kind, 'image');
  assert.equal(detectKind('https://x.com/page').kind, 'url');
  assert.equal(detectKind('#ff0000').kind, 'color');
  assert.equal(detectKind('rgb(1, 2, 3)').kind, 'color');
  assert.equal(detectKind('rebeccapurple').kind, 'none'); // not in the named set
  assert.equal(detectKind('red').kind, 'color');
  assert.equal(detectKind('2026-12-10').kind, 'date');
  assert.equal(detectKind('2026-12-10T22:00:00Z').kind, 'date');
  assert.equal(detectKind('hello world').kind, 'none');
  assert.equal(detectKind(42).kind, 'none');
});

test('detectKind decodes a JWT', () => {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: '123', name: 'John' }) + '.sig';
  const k = detectKind(jwt);
  assert.equal(k.kind, 'jwt');
  assert.equal(k.header.alg, 'HS256');
  assert.equal(k.payload.name, 'John');
  assert.match(previewLabel(k), /JWT · HS256/);
});

// -- schema ----------------------------------------------------------------
test('inferSchema types and integer vs number', () => {
  const r = parse('{"i":1,"n":1.5,"s":"x","b":true,"z":null}');
  const s = inferSchema(r.root);
  assert.equal(s.type, 'object');
  assert.equal(s.properties.i.type, 'integer');
  assert.equal(s.properties.n.type, 'number');
  assert.equal(s.properties.s.type, 'string');
  assert.equal(s.properties.b.type, 'boolean');
  assert.equal(s.properties.z.type, 'null');
});

test('inferDocumentSchema carries the 2020-12 dialect and required', () => {
  const r = parse('[{"x":1,"y":2},{"x":3}]');
  const s = inferDocumentSchema(r.root);
  assert.equal(s.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(s.type, 'array');
  assert.equal(s.items.type, 'object');
  assert.deepEqual(s.items.required, ['x']);
  assert.deepEqual(Object.keys(s.items.properties).sort(), ['x', 'y']);
});

test('mixed array items become anyOf; string formats inferred', () => {
  const r = parse('[1,"a"]');
  const s = inferSchema(r.root);
  assert.ok(s.items.anyOf);
  assert.deepEqual(s.items.anyOf.map((x) => x.type).sort(), ['integer', 'string']);
  const d = parse('{"when":"2026-12-10T22:00:00Z","link":"https://x.com"}');
  const ds = inferSchema(d.root);
  assert.equal(ds.properties.when.format, 'date-time');
  assert.equal(ds.properties.link.format, 'uri');
});

test('mergeSchemas collapses identical and unions differing', () => {
  assert.deepEqual(mergeSchemas([{ type: 'string' }, { type: 'string' }]), { type: 'string' });
  const m = mergeSchemas([{ type: 'string' }, { type: 'null' }]);
  assert.ok(m.anyOf);
});

// -- census ----------------------------------------------------------------
test('relatedValues census over an array field', () => {
  const r = parse('{"items":[{"s":"a"},{"s":"b"},{"s":"a"},{}]}');
  const c = relatedValues(r.root, parsePath('items[0].s'));
  assert.equal(c.total, 4);
  assert.equal(c.missing, 1);
  assert.equal(c.arrayPath, 'items');
  assert.equal(c.fieldPath, 's');
  assert.deepEqual(c.values[0], { value: '"a"', count: 2 });
  assert.deepEqual(c.values[1], { value: '"b"', count: 1 });
});

test('relatedValues counts nulls and a non-array selection', () => {
  const r = parse('{"items":[{"s":null},{"s":"a"}]}');
  const c = relatedValues(r.root, parsePath('items[0].s'));
  assert.equal(c.nulls, 1);
  const single = relatedValues(r.root, parsePath('items'));
  assert.equal(single.arrayPath, null);
  assert.equal(single.total, 1);
});

// -- csv -------------------------------------------------------------------
test('toCSV flattens an array of objects with escaping', () => {
  const r = parse('[{"a":1,"b":"x,y"},{"a":2,"b":"q\\"z"}]');
  const csv = toCSV(r.root);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'a,b');
  assert.equal(lines[1], '1,"x,y"');
  assert.equal(lines[2], '2,"q""z"');
});

test('toCSV handles primitives, missing keys and nested values', () => {
  const r = parse('[{"a":1},{"a":2,"b":{"n":5}}]');
  const csv = toCSV(r.root);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'a,b');
  assert.equal(lines[1], '1,');
  assert.equal(lines[2], '2,"{""n"":5}"');
  // a nested cell is its JSON as written: numbers verbatim, a repeated key kept
  const exact = toCSV(parse('[{"a":{"big":9001111111140993123,"f":1.10,"k":1,"k":2}}]').root).trim().split('\n');
  assert.equal(exact[1], '"{""big"":9001111111140993123,""f"":1.10,""k"":1,""k"":2}"');
  const prim = toCSV(parse('[1,2,3]').root);
  assert.equal(prim.trim().split('\n')[0], 'value');
});

test('csvCell quotes only when needed', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell('a\nb'), '"a\nb"');
});
test('schema: one object requires each of its keys; every member read; a format only if all have it', async () => {
  const { inferSchema } = await import('../js/schema.js');
  const { parse } = await import('../js/json-parse.js');
  const one = (t) => inferSchema(parse(t).root);
  assert.deepEqual(one('{"a": 1, "b": 2}').required, ['a', 'b']);
  assert.equal(Object.keys(one(JSON.stringify(Object.fromEntries(Array.from({ length: 60 }, (_, i) => ['k' + i, i])))).properties).length, 60);
  assert.deepEqual(one('["2020-01-01", "hello"]').items, { type: 'string' });
  assert.deepEqual(one('["2020-01-01", "2021-02-03"]').items, { type: 'string', format: 'date' });
  assert.deepEqual(one('[1, 2.5]').items, { type: 'number' });
});

test('schema: members of an anyOf merge by the same rules', () => {
  const items = (t) => inferSchema(parse(t).root).items;
  const want = { anyOf: [{ type: 'string' }, { type: 'number' }] };
  assert.deepEqual(items('[[1, "2020-01-01"], [2.5, "x"]]').items, want);
  assert.deepEqual(items('[[1, "a"], [2.5]]').items, want);
});

test('date previews: only real dates; a time without a zone as written', () => {
  for (const v of ['2024-02-30', '2023-02-29', '2024-01-01T24:00Z', '2024-13-01']) assert.equal(detectKind(v).kind, 'none', v);
  assert.equal(previewLabel(detectKind('2024-02-29')), '2024-02-29 (Thursday)');
  assert.equal(previewLabel(detectKind('2024-01-01T10:00')), '2024-01-01T10:00 (Monday; no time zone given)');
  assert.equal(previewLabel(detectKind('2024-01-01T10:00:00+0530')), '2024-01-01 04:30:00 UTC');
  const tok = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.equal(previewLabel(detectKind(`${tok({ alg: { x: 1 } })}.${tok({ a: 1 })}.sig`)), 'JWT');
});

test('census: long values shown cut, every distinct one counted', () => {
  const arr = Array.from({ length: 60 }, (_, i) => ({ s: i + 'x'.repeat(5000) }));
  const c = relatedValues(parse(JSON.stringify(arr)).root, parsePath('$[0].s'));
  assert.equal(c.distinct, 60); assert.equal(c.values.length, 50);
  assert.ok(c.values.every((v) => v.value.length < 130), 'cut');
  const same = relatedValues(parse(JSON.stringify([{ s: 'y'.repeat(300) }, { s: 'y'.repeat(300) }])).root, parsePath('$[0].s'));
  assert.equal(same.distinct, 1); assert.equal(same.values[0].count, 2);
});

test('dates in years 0-99 preview; census ties keep document order', () => {
  assert.equal(previewLabel(detectKind('0050-01-01')), '0050-01-01 (Saturday)');
  assert.equal(detectKind('0099-02-29').kind, 'none');
  const c = relatedValues(parse('[1, "a", true, "1", null]').root, parsePath('$[0]'));
  assert.deepEqual(c.values.map((v) => v.value), ['1', '"a"', 'true', '"1"', 'null']);
});

test('schema: every document validates against its own schema; linear in depth; a million values and more all read', async () => {
  const Ajv = (await import('../vendor/ajv2020.mjs')).default;
  const { toPlain } = await import('../js/tree-query.js');
  const self = (t) => { const root = parse(t).root; const fn = new Ajv({ allErrors: true, strict: false, ownProperties: true }).compile(inferDocumentSchema(root)); return fn(toPlain(root)) || fn.errors.map((e) => e.instancePath + ' ' + e.message).join('; '); };
  for (const t of ['[{"a":1},{"a":{"x":1}},{"a":{}},{"a":"s"}]', '[[{"a":1},{}],[2]]', '[{"a":1},{"constructor":"x"}]', '[' + '1,'.repeat(50) + '"late"]', '[{"k":1,"k":"x"},{"k":2}]'])
    assert.equal(self(t), true, t);
  let s = '1'; for (let i = 0; i < 400; i++) s = `[${s},"x"]`;
  const t0 = performance.now(); inferSchema(parse(s).root); assert.ok(performance.now() - t0 < 1000);
  // (a sample's schema -- past a million values, 50 items an array -- failed the string at the end)
  assert.equal(self('[' + Array.from({ length: 1100000 }, (_, i) => i).join(',') + ',"late",{"k":1}]'), true);
});

test('detectKind: a JWT has an object header and claims -- "W10.W10.x" (two []) is not one', () => {
  const tok = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  assert.equal(detectKind('W10.W10.x').kind, 'none');
  assert.equal(detectKind(tok({ alg: 'HS256' }) + '.' + tok({ sub: 1 }) + '.sig').kind, 'jwt');
});

test('refFanOut: refs that multiply are told from a recursive one', () => {
  const defs = {}; for (let i = 0; i < 30; i++) defs['d' + i] = { allOf: [{ $ref: '#/$defs/d' + (i + 1) }, { $ref: '#/$defs/d' + (i + 1) }] }; defs.d30 = { type: 'number' };
  assert.ok(refFanOut({ $defs: defs, items: { $ref: '#/$defs/d0' } }) > REF_FANOUT);
  assert.ok(refFanOut({ $defs: { node: { type: 'object', properties: { kids: { type: 'array', items: { $ref: '#/$defs/node' } } } } }, $ref: '#/$defs/node' }) < 100);
  assert.ok(refFanOut({ definitions: { 'a/b': { type: 'string' } }, properties: { x: { $ref: '#/definitions/a~1b' } } }) < 100);
  // (by $anchor, by $id; and a wide schema of many definitions, refs under properties, not flagged)
  const an = {}; for (let i = 0; i < 30; i++) an['d' + i] = { $anchor: 'a' + i, allOf: [{ $ref: '#a' + (i + 1) }, { $ref: '#a' + (i + 1) }] }; an.d30 = { $anchor: 'a30' };
  assert.ok(refFanOut({ $defs: an }) > REF_FANOUT);
  assert.ok(refFanOut({ $defs: { x: { $id: 'urn:x', allOf: [{ $ref: 'urn:y' }, { $ref: 'urn:y' }] }, y: { $id: 'urn:y', allOf: Array.from({ length: 2 }, () => ({ $ref: 'urn:z' })) }, z: { $id: 'urn:z' } } }) >= 7);
  const wide = {}; for (let i = 0; i < 600; i++) wide['d' + i] = { type: 'object', properties: Object.fromEntries(Array.from({ length: 8 }, (_, j) => ['p' + j, { $ref: '#/definitions/d' + ((i * 7 + j) % 600) }])) };
  assert.ok(refFanOut({ definitions: wide, $ref: '#/definitions/d0' }) <= REF_FANOUT); // (a path through many definitions, not their product)
  // (two subschemas for one child, at every level: properties and patternProperties, items and contains)
  for (const two of [(n) => ({ properties: { x: { $ref: n } }, patternProperties: { '^x$': { $ref: n } } }), (n) => ({ items: { $ref: n }, contains: { $ref: n } })]) {
    const d = {}; for (let i = 0; i < 30; i++) d['d' + i] = two('#/$defs/d' + (i + 1)); d.d30 = {};
    assert.ok(refFanOut({ $defs: d }) > REF_FANOUT);
  }
  assert.ok(refFanOut({ $id: 'https://x.example/root.json', $defs: Object.fromEntries([...Array.from({ length: 30 }, (_, i) => ['d' + i, { allOf: [{ $ref: 'root.json#/$defs/d' + (i + 1) }, { $ref: 'root.json#/$defs/d' + (i + 1) }] }]), ['d30', {}]]) }) > REF_FANOUT);
});

// (digits-only short hex: an issue number, not a colour; a data:image whose base64 is not base64: no image)
test('detectKind: #123 is no colour, #000 and #fff are; a broken base64 image is no image', () => {
  assert.notEqual(detectKind('#123').kind, 'color');
  assert.notEqual(detectKind('#1234').kind, 'color');
  assert.equal(detectKind('#000').kind, 'color');
  assert.equal(detectKind('#333').kind, 'color');
  assert.equal(detectKind('data:image/png;base64,iVBORw0KGgo').kind, 'image'); /* (no padding: the browser reads it) */
  assert.equal(detectKind("data:image/svg+xml;utf8,<svg><image href='data:image/png;base64,AAAA'/></svg>").kind, 'image');
  assert.notEqual(detectKind('data:image/png;base64,AA\u00a0AA').kind, 'image');
  assert.equal(detectKind('#fff').kind, 'color');
  assert.equal(detectKind('#123456').kind, 'color');
  assert.notEqual(detectKind('data:image/png;base64,!!!notbase64').kind, 'image');
  assert.equal(detectKind('data:image/svg+xml,%3Csvg%3E%3C/svg%3E').kind, 'image');
});

// (a path cut short -- "a.b[" from a link -- is no path: it read as a.b[0], unsaid)
test('parsePath: an unclosed or empty index is refused', () => {
  assert.throws(() => parsePath('a.b['));
  assert.throws(() => parsePath('a.b[]'));
  assert.throws(() => parsePath('["a[b')); assert.throws(() => parsePath("['a")); assert.throws(() => parsePath('["a"x]'));
  assert.deepEqual(parsePath('["a[b"]'), [{ key: 'a[b' }]);
  assert.deepEqual(parsePath('a[ 1 ]'), [{ key: 'a' }, { index: 1 }]);
});
