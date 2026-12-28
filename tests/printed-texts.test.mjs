// texts as programs print them: the tree and Repair read the same values
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, unquoteValue } from '../js/json-parse.js';
import { parseLoose } from '../js/json-compact.js';
import { plainC } from '../js/compact-query.js';
import { toPlain } from '../js/tree-query.js';
import { nearJson } from '../js/near-json.js';
import { jsonishFixes } from '../js/repair-worker.js';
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
test('dates and class names as console.log prints them', () => {
  assert.deepEqual(near('{ at: 2026-12-27T10:30:00.000Z, b: [ 2026-12-27 ] }'), { at: '2026-12-27T10:30:00.000Z', b: ['2026-12-27'] });
  assert.deepEqual(near("[ User { id: 1 }, User { id: 2 } ]"), [{ id: 1 }, { id: 2 }]);
  assert.deepEqual(near("{ q: [Object: null prototype] { a: '1' }, m: Map(2) { 'a' => 1, 'b' => 2 }, s: Set(2) { 1, 'x' }, u: Uint8Array(2) [ 1, 2 ] }"), { q: { a: '1' }, m: { a: 1, b: 2 }, s: [1, 'x'], u: [1, 2] });
  assert.match(nearJson('[ User { id: 1 } ]').did.join(), /class’s name \(User before a bracket\) left out/);
  assert.deepEqual(near('[True {a: 1}]'), [true, { a: 1 }]);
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
