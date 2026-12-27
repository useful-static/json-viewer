// Python's '''…''' written as a JSON text before the repairer (js/repair-worker.js tripleTexts)
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.self ??= globalThis;
const { tripleTexts, repairSideBySide } = await import('../js/repair-worker.js');
const { jsonrepair } = await import('../vendor/jsonrepair.mjs');
const read = (t) => { const r = tripleTexts(t); return JSON.parse(repairSideBySide(jsonrepair, r ? r.text : t)[0]); };

test('three quotes: a text over lines is one value, beside full-width marks too', () => {
  for (const [s, v] of [
    ["{'x：y2':'''第一行，\n第二行'''}", { 'x：y2': '第一行，\n第二行' }], ["{'x':'''a,\nb''', 'n': 1}", { x: 'a,\nb', n: 1 }], ['["""a\n"b" c""", 2]', ['a\n"b" c', 2]],
    ["['''a''', '''b\n''']", ['a', 'b\n']], ["{'x': ''''''}", { x: '' }], ["{'''k''': 1}", { k: 1 }], ["['''it\\'s \\x41\\\\ \\q \\\nend''']", ["it's A\\ \\q end"]], ["// it's '''\n{'x': '''a\r\nb'''}", { x: 'a\nb' }],
  ]) assert.deepEqual(read(s), v, s);
});
test('three quotes inside a text, cut off, or a stray quote each: left as they are', () => {
  for (const s of ['{"t": "it\'s \'\'\'so\'\'\' here"}', "{'x': '''a, 'b': 2}", "{x: ''', y: '''}", "{'t': \"a '''b\n''' c\"}", '{"a": ""}', "{'a': '', 'b': ''}"]) assert.equal(tripleTexts(s), null, s);
  const t = performance.now(); tripleTexts("'''a ".repeat(1e5)); tripleTexts("['''" + "', '''".repeat(5e4)); tripleTexts('"""'.repeat(1e5)); assert.ok(performance.now() - t < 1500);
});
