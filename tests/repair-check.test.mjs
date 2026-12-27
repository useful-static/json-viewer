// A repair read beside its source (js/repair-check.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRepair, checkSaid } from '../js/repair-check.js';

const kind = (s, o) => checkRepair(s, o).first?.kind;

test('checkRepair: what a repair took in, cut or changed is found, by its sign', () => {
  for (const [s, o, k] of [
    [`{'a': 'x', 5: 'y'}`, `{"a": "x', 5: 'y"}`, 'inner'], [`{a: 'x' b: 'y'}`, `{"a": "x' b: 'y"}`, 'inner'], [`"1" = "ok"`, `"1\\" = \\"ok"`, 'inner'], [`{""tab": 1}`, `{"\\"tab": 1}`, 'inner'],
    [`[0, {"12": "x: y, "21": "red"}]`, `[0, {"12": "x: y, ", "21": "red"}]`, 'tail'], [`{"a: 1,\n b": 2}`, `{"a: 1,\\n b": 2}`, 'lines'],
    [`[red', 1]`, `["red", "", 1]`, 'empty'], [`[5 items", 1]`, `[5, "items", 1]`, 'split'], [`[a, b", 1]`, `["a", "b", 1]`, 'split'], [`["a, b]`, `["a", "b"]`, 'split'],
    [`{"a": NULL, b: 1}`, `{"a": "NULL", "b": 1}`, 'word'], [`{"a": 1_000}`, `{"a": "1_000"}`, 'word'], ['{u "x", n: `it\'s`}', '{"u": "x", "n": "it\\"s"}', 'quote'], [`{\\u0061b: 1}`, `{"u0061b": 1}`, 'escape'],
  ]) assert.equal(kind(s, o), k, s);
});

test('checkRepair: a right repair is not named', () => {
  for (const [s, o] of [
    [`{a: 1, 'b': 'it\\'s', "c": \`x "y"\`,}`, `{"a": 1, "b": "it's", "c": "x \\"y\\""}`], [`{'a': 'it's', b: 'rock 'n' roll'}`, `{"a": "it's", "b": "rock 'n' roll"}`], [`{"a": 1, // it's, "x": [\n "b": ":", /* 'c': 2 */ "d": ","}`, `{"a": 1,\n "b": ":",  "d": ","}`],
    [`[red, "blue", http://x.y/a?b=1, #fff, [Object]]`, `["red", "blue", "http://x.y/a?b=1", "#fff", "[Object]"]`], [`{'a': True, 'b': None, 'c': (1, 2), 'd': nil}`, `{"a": true, "b": null, "c": [1, 2], "d": null}`], [`['a' => 1, 'b' => ['c']]`, `{"a" : 1, "b" : ["c"]}`],
    [`[0x1F, .5, +1, -0, 1.50]`, `[31, 0.5, 1, -0, 1.50]`], [`{_id: ObjectId("ab"), n: NumberLong(5), d: new Date("2026-01-01")}`, `{"_id": "ab", "n": 5, "d": "2026-01-01"}`], [`{"a": "x" + "y", 'b': 'one '\n 'two'}`, `{"a": "xy", "b": "one two"}`],
    [`{"a": [1, 2, ... 98 more items], "b": 1}`, `{"a": [1, 2], "b": 1}`], [`{"a": "Dear Ann,\nthank you: bye", b: 1}`, `{"a": "Dear Ann,\\nthank you: bye", "b": 1}`], [`{“a”: “b”, ‘c’: ‘it’s’}`, `{"a": "b", "c": "it’s"}`], [`{"a": "x`, `{"a": "x"}`], [`["`, `[""]`], [`{"a": "'x', 'y': 1", b: 2}`, `{"a": "'x', 'y': 1", "b": 2}`],
    [`{"html": "<a href="x">y</a>", b: 1}`, `{"html": "<a href=\\"x\\">y</a>", "b": 1}`], [`{"p": "C:\\\\a\\\\b", "u": "\\u00e9\\n", b: 1}`, `{"p": "C:\\\\a\\\\b", "u": "\\u00e9\\n", "b": 1}`],
  ]) assert.deepEqual(checkRepair(s, o).kinds, {}, s);
});

test('checkSaid: the first place by its line, and how many more', () => {
  const o = `{\n "a": "x', 5: 'y",\n "b": "NULL"\n}`;
  assert.equal(checkSaid(checkRepair(`{\n 'a': 'x', 5: 'y',\n 'b': NULL\n}`, o), o), 'check line 2: “x\', 5: \'y” may be more than one value, and 1 more place');
  assert.equal(checkSaid(checkRepair(`{\n 'a': 'x', 5: 'y',\n 'b': NULL\n}`, o), o, false), 'check: a text may be more than one value');
  assert.equal(checkSaid(checkRepair('[5 items"]', '[5, "items"]'), '[5, "items"]'), 'check line 1: 5, "items" may have been one text');
  assert.equal(checkSaid(checkRepair('[1,]', '[1]'), '[1]'), '');
});

test('checkRepair: 20 KB of any one or two characters, in the text or its repair, in linear time', () => {
  const C = [...'"\'[,:/\\ \na'], n = 2e4; let worst = 0;
  for (const a of C) for (const b of C) {
    const run = (a + b).repeat(n / 2), s = JSON.stringify(run);
    for (const [src, out] of [[run, s], ['[' + run, `[${s}, "x", 1]`], [run, '["[[[["' + ',"[[[["'.repeat(200) + ']'], [`'${run}`, `["${'a'.repeat(9)}", ${s}]`], [run, '[' + 'null,'.repeat(2000) + '1]']]) { const t = performance.now(); checkRepair(src, out); worst = Math.max(worst, performance.now() - t); }
  }
  assert.ok(worst < 400, /* (2,400 ms where a run was read again for every token) */ `${worst} ms`);
});

test('checkRepair: quotes and line ends of prose are a text\'s own; a sign at a number is said, not thrown', () => {
  for (const v of ['Click "Save" then "Close" now', 'Is it "a" or "b"?', 'from "A" to "B" and on', 'Ingredients:\nFlour: 200 g\nSugar: 50 g', 'Hi team,\nNote: we meet at 5']) assert.deepEqual(checkRepair(`{"t": "${v}", "ok": true}`, `{"t": ${JSON.stringify(v)}, "ok": true}`).kinds, {}, v);
  for (const [s, o] of [[`{"a": "x "b": "y"}`, `{"a": "x \\"b\\": \\"y"}`], [`{"a": "x,\n b: 'y'", c: 1}`, `{"a": "x,\\n b: 'y'", "c": 1}`]]) assert.ok(kind(s, o), s);
  const o = '[1,2,{},[3,4]]'; assert.equal(typeof checkSaid({ first: { kind: 'opener', at: 9, to: 10 }, n: 1, kinds: {} }, o), 'string');
});
