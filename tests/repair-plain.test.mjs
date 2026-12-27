// Repair's plain readings: a text cut off and slips of one character
// (js/near-json.js), JSON Lines a line at a time (js/repair-lines.js), what
// copying puts around JSON (js/json-wraps.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearJson } from '../js/near-json.js';
import { repairLines, linesSaid } from '../js/repair-lines.js';
import { repairWrapped } from '../js/json-wraps.js';
import { topValues, jsonishFixes } from '../js/repair-worker.js';
import { jsonrepair } from '../vendor/jsonrepair.mjs';

const near = (s) => { const r = nearJson(s); return r && JSON.parse(r.text); };
test('a text cut off: a key cut inside left out, one with no value null, the rest kept', () => {
  assert.deepEqual(near('{"a":1,"b'), { a: 1 });
  assert.match(nearJson('{"a":1,"b').did[0], /“b”.*left out/);
  assert.deepEqual(near('{"a":1,"b"'), { a: 1, b: null });
  assert.deepEqual(near('{"a":1,"b":'), { a: 1, b: null });
  assert.deepEqual(near('{"a":[1,{"b":"x\\'), { a: [1, { b: 'x' }] });
  assert.deepEqual(near('{"a":"x\\u00'), { a: 'x' });
  assert.deepEqual(near('{"a":tr'), { a: true });
  assert.deepEqual(near('{"a":-'), { a: null });
  assert.deepEqual(near('[1,2,'), [1, 2]);
  assert.deepEqual(near('{"'), {});
  const t = '{"id":7,"name":"Ann \\"x\\"","tags":["a","b"],"on":true,"n":-1.5e3}';
  for (let i = 1; i < t.length; i++) { const r = nearJson(t.slice(0, i)); assert.ok(r, t.slice(0, i)); assert.equal(r.cut, true); }
});
test('slips with one reading', () => {
  for (const [s, want] of [
    ['{"a"::1}', { a: 1 }], ['{"a"=1,"b"=>2}', { a: 1, b: 2 }], ['{"a":1;"b":2}', { a: 1, b: 2 }], ['{"a":1"b":2}', { a: 1, b: 2 }],
    ['{""a":1}', { a: 1 }], ['{"a"":1}', { a: 1 }], ['["a","b""]', ['a', 'b']], ["{'a':'it's'}", { a: "it's" }], ['{"a":`it\'s`}', { a: "it's" }],
    ['{"a":"He said "no" twice","b":1}', { a: 'He said "no" twice', b: 1 }], ['{"a":"run "x"","b":1}', { a: 'run "x"', b: 1 }],
    ['[{"a":1}},{"a":2}]', [{ a: 1 }, { a: 2 }]], ['[{"a":1],{"a":2}]', [{ a: 1 }, { a: 2 }]], ['{"a":{"b":1}},"c":2}', { a: { b: 1 }, c: 2 }],
    ['[1, 2, …]', [1, 2]], ['{"a":1, …, "b":2}', { a: 1, b: 2 }], ['{"a":"x","b":[...]}', { a: 'x', b: [] }], ['{"d":new Date("2026-01-01")}', { d: '2026-01-01' }],
  ]) assert.deepEqual(near(s), want, s);
});
test('two readings, or none: left to the repairer', () => {
  for (const s of ['[1,,2]', '["a""b"]', '["a",b","c"]', '{"a":"Dev,"b":12}', '{"size":"5"","b":1}', '{"a":"x\ny","b":1,}', '{a: hello}', '["a" + "b"]', '{"a":1,"b:2}', '{"a":1},{"b":2}', '{"a":1}', '{"p":"C:\\temp","b":1,}', 'x', ''])
    assert.equal(nearJson(s), null, s);
});
test("a Windows path's backslashes kept, \\' an apostrophe", () => {
  const fx = (s) => JSON.parse(jsonishFixes(s, true).text);
  assert.deepEqual(fx('{"p":"C:\\temp\\new","q":"D:\\Apps\\"}'), { p: 'C:\\temp\\new', q: 'D:\\Apps\\' });
  assert.deepEqual(fx('{"a":"it\\\'s"}'), { a: "it's" });
  assert.equal(jsonishFixes('{"p":"C:\\\\temp"}', true).changed, false);
});

const one = (t) => { const r = nearJson(t); if (r) return { text: r.text, did: r.did, cutOff: r.cut }; try { return { text: jsonrepair(t) }; } catch (e) { return { error: String(e.message).replace(/position (\d+)/, (_, p) => `line 1, column ${+p + 1}`) }; } };
const kept = (l) => JSON.stringify(l).slice(0, -1);
const lines = (t) => repairLines(t, one, topValues);
test('JSON Lines: each broken line on its own, the good ones as they were', () => {
  const r = lines(`[{"a": 1, "b":  2},\n${kept('{"a":3,"b')}\n,{"a":4 },\n${kept('{"a":5,"b":"x')}\n,{"a":6}\n]`);
  assert.equal(r.text, '[{"a": 1, "b":  2},\n{"a":3},\n{"a":4 },\n{"a":5,"b":"x"},\n{"a":6}\n]');
  assert.equal(r.lines.mended, 2); assert.equal(r.lines.cut, 2); assert.equal(r.lines.leftN, 0);
  assert.match(linesSaid(r.lines), /^repaired, line by line — 2 of 2 broken lines mended, the 3 good ones as they were \(2 lines cut off are closed where they end/);
});
test('JSON Lines: a line that cannot be mended stays, and is named', () => {
  const bad = '{"a":[1,,{]:', r = lines(`[${kept('{"a":1')}\n,${kept(bad)}\n,{"a":2}\n]`);
  assert.equal(r.text, `[{"a":1},\n${kept(bad)}\n,{"a":2}\n]`);
  assert.equal(r.lines.leftN, 1); assert.equal(r.lines.left[0].line, 2);
  assert.match(linesSaid(r.lines), /repaired in part.*1 of 2 broken lines mended.*1 left as it is: line 2 \(/);
  assert.match(lines(`[{"a":2},\n${kept(bad)}\n]`).error, /the broken line could not be mended — line 2/);
});
test('JSON Lines: text, comments, two values on a line, line ends, blank lines, other layouts', () => {
  assert.match(lines(`[${kept('Traceback (most recent call last):')}\n,{"a":2}\n]`).error, /^the broken line could not be mended — line 1 \(/);
  assert.equal(lines(`[{"a":1},\n${kept('// note')}\n,{"a":2}\n]`).text, '[{"a":1},\n\n{"a":2}\n]');
  assert.equal(lines(`[{"a":1}{"a":2},\n{"a":3}\n]`).text, '[{"a":1},\n{"a":2},\n{"a":3}\n]');
  assert.equal(lines(`[{"a":1},\r\n${kept('{"a":3,"b\r')}\n,{"a":2}\r\n]`).text, '[{"a":1},\r\n{"a":3},\r\n{"a":2}\r\n]');
  assert.equal(lines(`[{"a":1},\n\n${kept('{"a":3')}\n]`).text, '[{"a":1},\n\n{"a":3}\n]');
  assert.deepEqual(lines('[\n  {\n    "a": 1,\n  }\n]'), { notLines: true });
  assert.deepEqual(lines('{"a":1}'), { notLines: true });
});

test('what copying puts around JSON taken off, and said', () => {
  const w = (t) => { const r = repairWrapped(t, one); assert.ok(!r.error, t + ' ' + r.error); return [JSON.parse(r.text), (r.did || []).join('; ')]; };
  for (const [t, want, said] of [
    ['1 {\n2   "a": 1,\n3   "b": 2\n4 }', { a: 1, b: 2 }, /line numbers/], ['> {\n>   "a": 1\n> }', { a: 1 }, /“>”/],
    ['{&quot;a&quot;:&quot;x &amp; y&quot;}', { a: 'x & y' }, /&quot;/], ['{\\"a\\":\\"say \\\\\\"hi\\\\\\"\\"}', { a: 'say "hi"' }, /read as "/],
    ['{\\n  \\"a\\": 1\\n}', { a: 1 }, /escaped/], ['const x = {a: 1, "b": \'y\'};', { a: 1, b: 'y' }, /const x =/], ['json\n[1,2]', [1, 2], /“json”/],
    ['Here is the JSON:\n\n{"a":1}\n\nLet me know.', { a: 1 }, /Here is the JSON.*Let me know/], ['[\n  1,\nShow more\n  2\n]', [1, 2], /“Show more”/],
    ['{"a":1,\u200b"b":2}', { a: 1, b: 2 }, /not seen/],
  ]) { const [v, s] = w(t); assert.deepEqual(v, want, t); assert.match(s, said, t); }
  const long = JSON.stringify({ a: 'word '.repeat(60), b: [1, 2, 3] });
  assert.deepEqual(w(long.replace(/.{80}/g, '$&\n'))[0], JSON.parse(long));
});
test('no piece of a document taken for words around it', () => {
  for (const t of ['{"a":1} {"b":2}', '{a:1}\n{"b":2}', 'a: 1, b: {"c":1}', '"a":1,"b":{"c":2}}', '[1,2] x {"a":1}', '[\n  hello\n]', '1 {"a":1}']) {
    const r = repairWrapped(t, one); assert.ok(!(r.did || []).some((d) => /left out/.test(d)), t);
  }
});

test('Repair: words one a line in a list are its values; a missing comma goes after the value, not on the next line', async () => {
  const { repairWrapped } = await import('../js/json-wraps.js'), { nearJson } = await import('../js/near-json.js');
  const asked = []; const one = (t) => { asked.push(t); return { text: t, note: {} }; };
  for (const t of ['{"a": [\nred\ngreen\n]}', '[\nred\n]', '{"a":\nred\n}']) { repairWrapped(t, one); assert.equal(asked.pop(), t); }
  assert.equal(repairWrapped('{"a": 1,\nShow more\n"b": 2}', one).text, '{"a": 1,\n"b": 2}');
  assert.equal(nearJson('{\n"a": 1\n"b": 2\n}').text, '{\n"a": 1,\n"b": 2\n}');
  assert.equal(nearJson('[1 2 3]').text, '[1, 2, 3]');
});

test('Repair: what stands in a value is no wrap, and stays', () => {
  const seen = (t) => { const a = []; repairWrapped(t, (x) => { a.push(x); return { text: x, note: {} }; }); return a; };
  for (const t of ["{'t': '\u0645\u06cc\u200c\u062e\u0648', 'n': None}", "{'html': '&lt;a href=&quot;x&quot;&gt;Tom', 'n': None}", String.raw`{re: '\\d+ \"x\"', n: 1}`, '["red",\ngreen\n"blue"]', "{'user': {'id': 1},, 'total': 97"]) assert.deepEqual(seen(t), [t], t);
  assert.equal(nearJson(String.raw`{"qa": "Q:\nWhat now?", "n": 1,}`).text.replace(/\s/g, ''), String.raw`{"qa":"Q:\nWhatnow?","n":1}`);
});

test('repairLines: a reason several broken lines share is said once', () => {
  const bad = '{"a":[1,,{]:', r = lines(`[{"a":2},\n${kept(bad)}\n,${kept(bad)}\n]`);
  assert.match(r.error, /lines 2, 3 \([^()]*(?:\([^()]*\)[^()]*)*\)$/);
});

test('Repair: two values after a word are both kept; a zero-width character beside a bare key goes', () => {
  assert.deepEqual(JSON.parse(repairWrapped('Response: {"a": 1}\n{"b": 2}', one).text), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(JSON.parse(repairWrapped('{\n  \u200bname: 1,\n  b: 2\n}', one).text), { name: 1, b: 2 });
});

test('Repair: a zero-width character beside a bare key goes, an apostrophe in a value before it or not', () => {
  for (const v of ["5' 11", "the dogs' bowl", "'tis", 'a ` b']) assert.deepEqual(JSON.parse(repairWrapped(`{"h": "${v}", \u200bname: "Ann"}`, one).text), { h: v, name: 'Ann' }, v);
  const t = '{' + '"h": "x", \u200bname: 1, '.repeat(20000) + '"z": 1}', t0 = performance.now(); repairWrapped(t, (x) => ({ text: x, note: {} })); assert.ok(performance.now() - t0 < 2500);
});

test('nearJson: PHP pairs, Python sets and pieces, console.log, templates, other languages\' words -- read, and said', () => {
  for (const [t, want, said] of [
    ["['host' => 'db', 'port' => 5432]", { host: 'db', port: 5432 }, /PHP/], ["{'tags': {'x', 'y'}, 'b': 1}", { tags: ['x', 'y'], b: 1 }, /Python set/],
    ["['a red shoe '\n 'in a box', 'x']", ['a red shoe in a box', 'x'], /pieces/], ['[1, 2, ... 98 more items]', [1, 2], /98 more items/],
    ["{q: `SELECT 'x'\nFROM t`}", { q: "SELECT 'x'\nFROM t" }, /^$/], ['{q: `a \\${b} it\'s`}', { q: "a ${b} it's" }, /^$/], ['{"a": NULL, "b": [nil, TRUE]}', { a: null, b: [null, true] }, /NULL/], ['{\u201ea\u201c: \u201ex\u201c}', { a: 'x' }, /^$/],
  ]) { const r = nearJson(t); assert.ok(r, t); assert.deepEqual(JSON.parse(r.text), want, t); assert.match(r.did.join('; '), said, t); }
  assert.ok(!/= read as/.test(nearJson("['a' => 1]").did.join()));
});

test('nearJson: a string whose end is missing takes no member with it; long texts, last commas, number keys', () => {
  assert.equal(nearJson('{a: `x, \\n b: `y`}'.replace('\\n', '\n')), null);
  const k = nearJson("{'a': 'x', 5: 'y'}"); assert.deepEqual(JSON.parse(k.text), { a: 'x', 5: 'y' });
  const p = nearJson("[\n 'a' => 'x', // the last\n]"); assert.deepEqual(JSON.parse(p.text), { a: 'x' });
  const big = nearJson('["' + 'A'.repeat(9e6) + '", 1,]'); assert.equal(JSON.parse(big.text).length, 2);
  assert.deepEqual(nearJson('{"a": NULL}').did, ['NULL became null']); assert.equal(nearJson('[1, 2, ... 98 more items]').did.length, 1);
});

test('nearJson: an apostrophe at a word\'s end is its own, not another string\'s', () => {
  for (const [t, want] of [["{1: 'the dogs' bowl', 2: 'b'}", { 1: "the dogs' bowl", 2: 'b' }], ["['q' => 'SELECT 'x' FROM t', 'b' => 1]", { q: "SELECT 'x' FROM t", b: 1 }]]) assert.deepEqual(JSON.parse(nearJson(t).text), want, t);
});

test('nearJson: "..." and "... 5 more items" are each said', () => { assert.equal(nearJson('[1, ..., 2, ... 5 more items]').did.length, 2); });
