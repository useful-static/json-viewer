import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, nodeAtOffset, MAX_DEPTH } from '../js/json-parse.js';

test('valid primitives and containers parse ok', () => {
  for (const s of ['1', '-2.5e3', '"hi"', 'true', 'false', 'null', '{}', '[]', '{"a":[1,2,{"b":null}]}']) {
    const r = parse(s);
    assert.equal(r.ok, true, s);
    assert.equal(r.errors.length, 0, s);
  }
});

test('big integer is lossless in raw and value tree', () => {
  const r = parse('{"id":9001111111140993}');
  assert.equal(r.ok, true);
  const n = r.root.children[0].node;
  assert.equal(n.type, 'number');
  assert.equal(n.raw, '9001111111140993');
});

test('source ranges point at the value', () => {
  const text = '{"a": 123}';
  const r = parse(text);
  const n = r.root.children[0].node;
  assert.equal(text.slice(n.start, n.end), '123');
  assert.equal(r.root.start, 0);
  assert.equal(r.root.end, text.length);
});

test('multiple errors are reported at once', () => {
  const r = parse('{a:1, b:2,}');
  assert.equal(r.ok, false);
  const msgs = r.errors.map((e) => e.message).join('|');
  assert.match(msgs, /double-quoted/);
  assert.match(msgs, /trailing comma/);
  assert.ok(r.errors.length >= 2, 'at least two errors');
  for (const e of r.errors) { assert.ok(e.line >= 1 && e.col >= 1); }
});

test('trailing comma in array', () => {
  const r = parse('[1,2,]');
  assert.equal(r.ok, false);
  assert.match(r.errors.map((e) => e.message).join('|'), /trailing comma/);
});

test('single quotes are an error', () => {
  const r = parse("{'a':1}");
  assert.equal(r.ok, false);
  assert.match(r.errors[0].message, /single-quoted|double-quoted/);
});

test('unterminated string', () => {
  const r = parse('{"a":"oops}');
  assert.equal(r.ok, false);
  assert.match(r.errors.map((e) => e.message).join('|'), /unterminated string/);
});

test('NaN and Infinity are errors', () => {
  assert.equal(parse('NaN').ok, false);
  assert.equal(parse('Infinity').ok, false);
  assert.equal(parse('-Infinity').ok, false);
});

test('leading zeros are an error', () => {
  const r = parse('01');
  assert.equal(r.ok, false);
  assert.match(r.errors.map((e) => e.message).join('|'), /leading zeros/);
});

test('invalid escape', () => {
  const r = parse('"\\x"');
  assert.equal(r.ok, false);
  assert.match(r.errors.map((e) => e.message).join('|'), /invalid escape/);
});

test('valid escapes decode', () => {
  const r = parse('"a\\u0041\\n\\t\\"b"');
  assert.equal(r.ok, true);
  assert.equal(r.root.value, 'aA\n\t"b');
});

test('duplicate key is a warning, not an error', () => {
  const r = parse('{"a":1,"a":2}');
  assert.equal(r.ok, true);
  assert.ok(r.errors.some((e) => e.severity === 'warning' && /duplicate key/.test(e.message)));
});

test('empty document and trailing content', () => {
  assert.equal(parse('').ok, false);
  assert.equal(parse('  ').ok, false);
  const r = parse('{} garbage');
  assert.equal(r.ok, false);
  assert.match(r.errors.map((e) => e.message).join('|'), /trailing content/);
});

test('depth cap reports an error rather than overflowing', () => {
  const deep = '['.repeat(MAX_DEPTH + 5) + '1' + ']'.repeat(MAX_DEPTH + 5);
  const r = parse(deep);
  assert.equal(r.ok, false);
  assert.match(r.errors.map((e) => e.message).join('|'), /nesting deeper/);
});

test('nodeAtOffset finds the deepest node', () => {
  const text = '{"a":[10,20]}';
  const r = parse(text);
  const off = text.indexOf('20');
  const n = nodeAtOffset(r.root, off);
  assert.equal(n.type, 'number');
  assert.equal(n.raw, '20');
  assert.equal(nodeAtOffset(r.root, 0).type, 'object');
  assert.equal(nodeAtOffset(r.root, 999), null);
});

test('unterminated object and array', () => {
  assert.equal(parse('{"a":1').ok, false);
  assert.equal(parse('[1,2').ok, false);
});