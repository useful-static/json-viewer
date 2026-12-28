// texts as programs print them: the tree and Repair read the same values
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, unquoteValue } from '../js/json-parse.js';
import { parseLoose } from '../js/json-compact.js';
import { plainC } from '../js/compact-query.js';
import { toPlain } from '../js/tree-query.js';
import { nearJson } from '../js/near-json.js';
import { jsonishFixes } from '../js/repair-worker.js';
import { sniffYaml } from '../js/yaml.js';
import { repairAround } from '../js/json-around.js';

const raw = String.raw, tree = (t) => { const v = toPlain(parse(t).root); assert.deepEqual(plainC(parseLoose(t), 0), v, t); return v; };
const near = (t) => { const f = jsonishFixes(t, true), r = nearJson(t) || nearJson(f.text); return r && JSON.parse(r.text); };

test("a '…' text's escapes are the characters meant, in the tree as in Repair", () => {
  for (const [t, v] of [
    [raw`{'msg': 'one\ntwo\tx', 'u': 'caf\xe9 \u00e9'}`, { msg: 'one\ntwo\tx', u: 'café é' }], [raw`{'a\nb': 1}`, { 'a\nb': 1 }], [raw`['\\n', 'it\'s', 'say \"x\"', '\0']`, ['\\n', "it's", 'say "x"', '\0']],
    [raw`['\d+\\.', 'a\qb']`, ['\\d+\\.', 'a\\qb']], [raw`{'p': 'C:\new\temp', 'q': 'C:\\new'}`, { p: 'C:\\new\\temp', q: 'C:\\new' }], [raw`['C:\x86\bin']`, ['C:\\x86\\bin']],
  ]) { assert.deepEqual(tree(t), v, t); assert.deepEqual(near(t), v, t); }
  assert.equal(unquoteValue(raw`a\\nb\x4`), raw`a\nb\x4`);
});
test('names left out are named, three of them; an empty Set; a letter, a colon and a tab are no path', () => {
  assert.match(nearJson('[A {a: 1}, B {a: 1}, A {a: 1}, C {a: 1}, D {a: 1}]').did.join(), /5 names \(A, B, C, … before a bracket\) left out/);
  assert.deepEqual(near('{ a: Set(0) {}, b: Map(0) {} }'), { a: [], b: {} });
  assert.deepEqual(tree(raw`['Q:\tx', 'T:\t12', 'C:\temp']`), ['Q:\tx', 'T:\t12', 'C:\\temp']);
  assert.deepEqual(near("['it''s', 'a''b']") ?? null, null);
  assert.deepEqual(near("['it''s', 'b']"), ["it's", 'b']);
});
test('a log line is no YAML, a key with a space after its colon is', () => {
  assert.equal(sniffYaml("INFO:root:{'a': 1}"), false);
  assert.equal(sniffYaml('WARN:x: [1, 2]\nb: 2\n'), true);
});
test('a path on drive B is one by its second backslash; two kinds of quote, a key after a forgotten comma, Ruby in a text', () => {
  assert.deepEqual(tree(raw`['B:\tools\bin', 'C:\t1\x', 'Q:\nYes\r\nNo', 'A:\nb\tc']`), ['B:\\tools\\bin', 'C:\\t1\\x', 'Q:\nYes\r\nNo', 'A:\nb\tc']);
  assert.notDeepEqual(near("{'a':'b''s':'c'}"), { a: "b's':'c" });
});
test('a letter, a colon, a line break and an accent written as a number is no path', () => {
  assert.deepEqual(tree(raw`['A:\nCaf\u00e9 is open', 'B:\tools\users']`), ['A:\nCaf\u00e9 is open', 'B:\\tools\\users']);
});
test('dates and class names as console.log prints them', () => {
  assert.deepEqual(near('{ at: 2026-12-27T10:30:00.000Z, b: [ 2026-12-27 ] }'), { at: '2026-12-27T10:30:00.000Z', b: ['2026-12-27'] });
  assert.deepEqual(near("[ User { id: 1 }, User { id: 2 } ]"), [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(near("{ q: [Object: null prototype] { a: '1' }, m: Map(2) { 'a' => 1, 'b' => 2 }, s: Set(2) { 1, 'x' }, u: Uint8Array(2) [ 1, 2 ] }"), { q: { a: '1' }, m: { a: 1, b: 2 }, s: [1, 'x'], u: [1, 2] });
  assert.match(nearJson('[ User { id: 1 } ]').did.join(), /a name \(User before a bracket\) left out/);
  assert.deepEqual(near('[True {a: 1}]'), [true, { a: 1 }]);
  assert.deepEqual(JSON.parse(nearJson('{"a":]1,"b":2}').text), { a: 1, b: 2 }); // (a ] between a colon and its value)
  assert.equal(nearJson('{"a":]1]}'), null); // (that ] was a [)
  for (const t of ['["Hello", World]', '[Hello {name}]']) assert.equal(nearJson(t), null, t);
});
test('a text in pieces with an apostrophe in each, as pprint writes it; two texts of JSON stay two', () => {
  assert.deepEqual(near('["it\'s one, "\n "it\'s two", \'b\']'), ["it's one, it's two", 'b']);
  assert.deepEqual(near('["one, "\n "two"]'), ['one, ', 'two']);
});
test("Python's nan and inf", () => {
  assert.deepEqual(near("{'a': nan, 'b': [inf, -inf]}"), { a: 'NaN', b: ['Infinity', '-Infinity'] });
  assert.equal(parse("{'a': nan}").errors[1].message, 'nan is not JSON: write null');
});
test('what stands before it: a prompt, a log, a defaultdict', () => {
  const one = (t) => nearJson(t) || { text: t };
  for (const t of [">>> {'a': 1}", "INFO:root:{'a': 1}", "<ref *1> {a: 1}", "User {a: 1}", "defaultdict(<class 'int'>, {'a': 1})"]) assert.deepEqual(JSON.parse(repairAround(t, one).text), { a: 1 }, t);
});
