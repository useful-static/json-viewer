// one value in the middle of every line: Repair takes them out, and says what it left
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairAround, jsonAround } from '../js/json-around.js';

const none = () => ({ error: 'no' });
test('the value of each line, the words around it left out and said', () => {
  for (const [t, v] of [
    ['web1 got {"a":1} ok\nweb2 got {"a":2} ok\n', [{ a: 1 }, { a: 2 }]],
    ['sent {"a":"} \\" {"} to x\r\n\r\nsent {"b":[1,{"c":[]}]} to y\r\n', [{ a: '} " {' }, { b: [1, { c: [] }] }]],
    ['user ann: [{"a":1}] saved\nuser bo: [] {}'.replace('[] {}', '[{"a":2}]'), [[{ a: 1 }], [{ a: 2 }]]],
  ]) { const r = repairAround(t, none); assert.ok(r.text, t); assert.deepEqual(JSON.parse(r.text), v, t); assert.match(r.did[0], /^the words around the value on each line \(“.+”\) left out$/); assert.equal(jsonAround(t), null, 'a paste stays as it is'); }
});
test('not where a line has none, two, a broken one, or code', () => {
  for (const t of ['got {"a":1} ok\nnothing here\n', 'got {"a":1} and {"b":2}\ngot {"a":1} ok', 'got {"a":1 ok\ngot {"a":2} ok', 'f({"a":1});\nf({"a":2});', 'x = {"a":1};\ny = {"a":2};', 'got {"a":1,} ok']) assert.ok(repairAround(t, none).error, t);
  assert.deepEqual(repairAround('response: {"a":1} (200)\n', none), { text: '{"a":1}', note: {}, did: ['the words around it (“response: … (200)”) left out'] });
});
test('in time as the text is long', () => {
  const a = Date.now(); for (const l of ['w {"a":' + '['.repeat(3e6), 'w {"' + '\\"'.repeat(1e6), 'w ' + '{"a"'.repeat(5e5), 'w '.repeat(1e6)]) repairAround(l + '\n' + l.slice(0, 9), none); assert.ok(Date.now() - a < 3000);
});
