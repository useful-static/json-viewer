// firstEmptyElement: where an empty element is, which jsonrepair would read
// as a new array
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstEmptyElement, repairSideBySide, hexToDecimal, stripStrayBom, jsonishFixes } from '../js/repair-worker.js';
import { repairNote } from '../js/limits.js';
import { jsonrepair } from '../vendor/jsonrepair.mjs';

test('empty elements found', () => {
  assert.equal(firstEmptyElement('[1,2,3,,4]'), 7);
  assert.equal(firstEmptyElement('[,1]'), 1);
  assert.equal(firstEmptyElement('{,"a":1}'), 1);
  assert.equal(firstEmptyElement('[1 , ,\n 2]'), 5);
  assert.equal(firstEmptyElement('[.5,,1]'), 4);
});
test('strings and comments passed over', () => {
  assert.equal(firstEmptyElement('["a,,b", \'c,,d\']'), -1);
  assert.equal(firstEmptyElement('["a\\",,"]'), -1);
  assert.equal(firstEmptyElement('[1, // x,,\n 2]'), -1);
  assert.equal(firstEmptyElement('[1, /* ,, */ 2]'), -1);
});
test('quotes jsonrepair reads pass over their ,,', () => {
  assert.equal(firstEmptyElement('{"q": `a,,b`, "r": 1}'), -1);
  assert.equal(firstEmptyElement('[“a,,b”, 1, ]'), -1);
  assert.equal(firstEmptyElement('[‘a,,b’, 1]'), -1);
});
test('trailing commas are no empty element', () => {
  assert.equal(firstEmptyElement('{"a":[1,2,],"b":3,}'), -1);
});

// documents side by side: split only where a whole top-level value closed
test('documents side by side become one array, every one kept', () => {
  const [o, n] = repairSideBySide(jsonrepair, '{"a": 1}{"b": 2}');
  assert.equal(n, 2); assert.deepEqual(JSON.parse(o), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(JSON.parse(repairSideBySide(jsonrepair, '{"s":"}{"}{"t":1,}')[0]), [{ s: '}{' }, { t: 1 }]);
  const many = Array.from({ length: 10050 }, (_, i) => `{"i":${i}}`).join(' ');
  const [m, k] = repairSideBySide(jsonrepair, many);
  assert.equal(k, 10050); assert.equal(JSON.parse(m).length, 10050);
});
test('a value missing a comma inside is not read as documents side by side', () => {
  for (const s of ['{"a": 1 {"b": 2}}', '{"a":{"b":1}{"c":2}}', '{"a":[1,2]{"b":1}}', '{"a":1}}{"b":2}', '1 {"a":1}'])
    assert.throws(() => repairSideBySide(jsonrepair, s), /Unexpected character/, s);
});
test('comments, other quotes and a mismatched closer do not stop the split', () => {
  for (const [s, want] of [
    ['{"a":1, // it\'s\n "b":2}{"c":3}', [{ a: 1, b: 2 }, { c: 3 }]],
    ['{"a":1} /* x */ {"b":2}', [{ a: 1 }, { b: 2 }]],
    ['{"a":1 /* } */}{"b":2}', [{ a: 1 }, { b: 2 }]],
    ['{"a":[1}{"b":2}', [{ a: [1] }, { b: 2 }]],
    ['{“a”: “}”}{"b":1}', [{ a: '}' }, { b: 1 }]],
  ]) assert.deepEqual(JSON.parse(repairSideBySide(jsonrepair, s)[0]), want, s);
});
test('hex numbers written in decimal, outside strings and comments', () => {
  assert.deepEqual(hexToDecimal('{"a": 0x1F, "b": -0xff, "c": "0x10", d: +0X0A}'), { text: '{"a": 31, "b": -255, "c": "0x10", d: 10}', n: 3 });
  assert.deepEqual(hexToDecimal('[0x10, // 0x20\n 0xFFFFFFFFFFFFFFFFFF]'), { text: '[16, // 0x20\n 4722366482869645213695]', n: 2 });
  assert.equal(hexToDecimal('{"x0x1":1, "y": 10x1}').n, 0);
  assert.equal(hexToDecimal('{msg: call 0x10 now, k: 1,}').n, 0);
  assert.equal(hexToDecimal('{0x1: "a", b: 2,}').n, 0);
  assert.equal(hexToDecimal('{m: 0x10 apples}').n, 0);
  assert.equal(hexToDecimal('{\n  a: 0x10\n  b: 0x20\n}').text, '{\n  a: 16\n  b: 32\n}');
  assert.equal(hexToDecimal('0x1\n0x2').text, '1\n2');
  assert.equal(hexToDecimal('{n: NumberLong(0x10)}').text, '{n: NumberLong(16)}');
  for (const s of ['{m: 1.2.3.4 0x10}', '{m: v1.2 0x10}', '{m: café 0x10}', '{m: 0x10é}', '{m: issue #0x1F}', '{a: 0x10;}', '[- 0x10]', '{m: room 101 0x10}']) assert.equal(hexToDecimal(s).n, 0, s);
  assert.equal(hexToDecimal('{a: 0x10\r\n b: 0x20}').text, '{a: 16\r\n b: 32}');
  assert.equal(hexToDecimal('[1 0x2]').text, '[1 2]');
  assert.equal(hexToDecimal('["a" 0x10]').text, '["a" 16]');
  assert.equal(hexToDecimal('[0x1 0x2 0x3]').text, '[1 2 3]');
  const big = '1'.repeat(100);
  assert.equal(hexToDecimal(`[0x${big}, 1]`).text, `[${BigInt('0x' + big)}, 1]`);
});

test('stripStrayBom: outside strings only', () => {
  assert.deepEqual(stripStrayBom('{"a":1,\ufeff"b":2}'), { text: '{"a":1,"b":2}', n: 1, at: [7] });
  assert.deepEqual(stripStrayBom('{"a":"\ufeff"}'), { text: '{"a":"\ufeff"}', n: 0, at: [] });
  assert.deepEqual(stripStrayBom('{"a":"x\\"\ufeff"}'), { text: '{"a":"x\\"\ufeff"}', n: 0, at: [] });
  assert.deepEqual(stripStrayBom('[1,\ufeff\ufeff2]'), { text: '[1,2]', n: 2, at: [3, 3] });
  assert.equal(stripStrayBom('[1]').n, 0);
  assert.equal(stripStrayBom("{'a': '\ufeffx'}").n, 0);
  assert.equal(stripStrayBom('{"a": "l1\nl2\ufeff"}').n, 0);
  assert.deepEqual(stripStrayBom('/* say " */ \ufeff"b"'), { text: '/* say " */ "b"', n: 1, at: [12] });
});

test('jsonishFixes: Python tuples as arrays; calls, strings and sums left; many never closed stay quick', () => {
  const fx = (s) => JSON.parse(jsonrepair(jsonishFixes(s, true, true).text));
  assert.deepEqual(fx("{'a': (1, 2), 'e': (), 'o': (1,), 'n': ((1, 2), (3, 'a)b'))}"), { a: [1, 2], e: [], o: [1], n: [[1, 2], [3, 'a)b']] });
  assert.deepEqual(fx("[(1,'x'),(2,'y')]"), [[1, 'x'], [2, 'y']]);
  for (const s of ["{'a': (5)}", '{a: (1 + 2)}', '{"a": f(1, 2)}', '{"a": "(1, 2)"}']) assert.equal(jsonishFixes(s, true, true).tuples, 0, s);
  assert.deepEqual(fx("((1, 'a'), (2, 'b'))"), [[1, 'a'], [2, 'b']]);
  for (const s of ["{'n': 'O'Neil, (jr, sr)', 'p': (1, 2)}", '{"p": (1, 2), "n": "5" wide, (6, 7) cm", "c": 3}']) assert.equal(jsonishFixes(s, true, true).stray, true, s);
  assert.equal(jsonishFixes("{'a': (1, 'x'), \"b\": 'c' # d\n}", true, true).stray, false);
  for (const s of ["{'a': 'x', 'b': 'O'Neil, (jr, sr)', 'c': 1}", '{"size": "5" wide, (6, 7) cm", "b": 1}']) assert.equal(jsonishFixes(s, true).tuples, 0, s); // (only when asked: a stray quote's string)
  const t0 = Date.now(); jsonishFixes('[' + '(1,'.repeat(24000), true, true); assert.ok(Date.now() - t0 < 3000);
});

test('jsonishFixes: unknown escapes kept, # comments out, JSON5 numbers, raw control characters', () => {
  const fx = (s) => jsonishFixes(s).text;
  assert.equal(fx('{"a":"x\\qy"}'), '{"a":"x\\\\qy"}');
  assert.equal(JSON.parse(jsonrepair(fx('{"a":"\\x41"}'))).a, '\\x41');
  // (# comments: only asked for -- the worker asks when nothing else repairs -- and never a cut holding a ")
  assert.equal(fx('# top\n{"a":1}'), '# top\n{"a":1}');
  assert.equal(jsonishFixes('# top\n{"a":1}', true).text, '\n{"a":1}');
  assert.deepEqual(JSON.parse(jsonrepair(jsonishFixes('{"a":1, # c\n"b":2}', true).text)), { a: 1, b: 2 });
  for (const s of ['{"a": "it"s", "b": "x # y"}', '{"a": "5" tall", "b": "x # y", "c": 3}', '["a # b"," [["a # b", 1e5]]]']) assert.equal(jsonishFixes(s, true).hash, 0, s);
  assert.equal(fx('["x", -.5"]'), '["x", -.5"]'); // (a stray quote's string: no whole token)
  // (a line's first # its comment, a " in it too -- a line commented out; after a word, a value's)
  const hx = (s) => jsonishFixes(s, true);
  assert.equal(hx('{\n  "a": 1,\n  # "b": 2\n}').text, '{\n  "a": 1,\n  \n}'); // (a line commented out, its quotes with it)
  assert.equal(hx('[\n  # list\n  1, # one\n  2 # two\n]').text, '[\n  \n  1, \n  2 \n]');
  assert.equal(hx('{\n  "a": 1, # don\'t touch\n  "b": 2 # the "b" field\n}').hash, 2);
  for (const s of ['[# -1.5e-3, -0.5]', '{note: see # below, n: 1}', '{"a": "it"s", "b": "1 # y"}', '{"a": "it"s 5 # y z", "b": [1, 2]}']) assert.equal(hx(s).hash, 0, s);
  // (a key line commented out, its value a string; no space after , or {)
  assert.equal(hx('{\n  "deps": {\n    "x": "1",\n    # "y": "2",\n    "z": "3"\n  }\n}').hash, 1);
  assert.equal(hx('[\n  "a",\n  # "b",\n  "c"\n]').text, '[\n  "a",\n  \n  "c"\n]');
  assert.equal(hx('{"a": 1,# c\n "b": 2}').text, '{"a": 1,\n "b": 2}');
  assert.equal(hx('[false, 42]\r\n# end "z"').text, '[false, 42]\r\n'); // (no space; after a word; cuts ending as a string ends)
  assert.deepEqual(JSON.parse(jsonrepair(fx('[.5// c\n, 1]'))), [0.5, 1]);
  assert.equal(fx('{c: +Infinity, d: +1, e: .5, f: -.5}'), '{c: Infinity, d: 1, e: 0.5, f: -0.5}');
  assert.equal(fx('.5'), '0.5');
  assert.equal(fx('{"a":"a\u0001b"}'), '{"a":"a\\u0001b"}');
  // (left alone: a value's #, good escapes, valid JSON)
  for (const s of ['{color: #fff}', '{"u":"\\u00e9\\n\\"x"}', '{"a": 1.5, "b": -2}', '[-1, 0.5]']) assert.equal(jsonishFixes(s).changed, false, s);
});
test('repairNote: a stray quote is no cut and no comment', () => {
  const t = '{"a": "it"s", "b": "http://h/p"}';
  const n = repairNote(t, jsonrepair(t));
  assert.equal(n.cut, false); assert.equal(n.comments, false);
  const c = '{"a": "x", // c\n"b": 1}';
  assert.equal(repairNote(c, jsonrepair(c)).comments, true);
  const cut = '{"a": "abc';
  assert.equal(repairNote(cut, jsonrepair(cut)).cut, true);
});
