// The WebAssembly parser (wasm/parse.c through js/wasm-parse.js) must return
// exactly what parseCompact returns -- every array, the line starts, node
// count, depth, the repeated keys and their order -- and throw BAIL where it
// throws BAIL. Needs wasm/parse.wasm: run ./build-wasm.sh first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { parseCompact, editCompact as editCompact0, settle, BAIL } from '../js/json-compact.js';
// (an edited tree may hold its offset shift -- json-compact settle; these
// tests read its arrays whole, so each edit's tree is settled)
const editCompact = (...a) => { const r = editCompact0(...a); if (r && typeof r === 'object') settle(r); return r; };
import { formatC, formatCompact } from '../js/compact-query.js';
import { loadWasm, parseFast, utf8Text, wasmParse, formatFast, wasmFormat } from '../js/wasm-parse.js';
import { generatedDoc, fixtures, scalars } from './sample-docs.mjs';

const WASM = new URL('../wasm/parse.wasm', import.meta.url);
assert.ok(existsSync(WASM), 'wasm/parse.wasm is missing: run ./build-wasm.sh');
assert.ok(await loadWasm(readFileSync(WASM)), 'wasm/parse.wasm does not compile');
wasmParse.min = 0; // every text through the module (the app keeps small ones in JS)

// (a tree's node arrays as far as len: the module's run on into their room,
// which every reader stops short of -- wasm-parse.js)
const NODE_ARRAYS = ['type', 'start', 'end', 'first', 'next', 'count', 'keyStart'];
const upToLen = (t) => (t && typeof t === 'object' && t.len !== undefined ? { ...t, ...Object.fromEntries(NODE_ARRAYS.map((k) => [k, t[k].subarray(0, t.len)])) } : t);
const outcome = (f) => { try { return upToLen(f()); } catch (e) { if (e === BAIL) return 'BAIL'; throw e; } };
function same(src, what) {
  const runs = wasmParse.runs;
  const got = outcome(() => parseFast(src)), want = outcome(() => parseCompact(src));
  assert.deepEqual(got, want, what);
  return wasmParse.runs - runs;
}

const keys = (n, dupAt = -1) => '{' + Array.from({ length: n }, (_, i) => `"k${i === dupAt ? 0 : i}": ${i}`).join(', ') + '}';
const DOCS = [
  ...fixtures(), ['generated', generatedDoc()], ['generated pretty', formatC(parseCompact(generatedDoc()), { indent: 2 })],
  ...scalars.filter((s) => s.isWellFormed()).map((s, i) => [`scalar ${i}`, s]),
  // non-ASCII: offsets in UTF-16 units, from 2-, 3- and 4-byte UTF-8
  ['non-ASCII', '{"é": ["ü", "中文", "😀x", "a😀😀b"], "k😀": {"日本": "\\u00e9é"}, "n": [1, "é"]}'],
  ['non-ASCII pretty', '[\n  "é",\n  {\n    "😀": "中"\n  },\n  "end"\n]'],
  // repeated keys: small objects in place, nested, then objects past 16 keys
  // and keys with escapes (decoded: "\u0061" is "a"), raised in parse order
  ['repeats small', '{"a": 1, "b": {"x": 1, "x": 2, "y": [{"q": 1, "q": 2}]}, "a": 3, "c": {"a": 1}}'],
  ['repeats past 16 keys', `[${keys(16, 15)}, ${keys(17, 16)}, ${keys(40, 33)}, {"o": ${keys(20, 19)}, "o": ${keys(3, 2)}}]`],
  ['repeats with escapes', '{"a": 1, "\\u0061": 2, "b": {"\\n": 1, "\\u000a": 2}, "c": {"x": 1, "x": 2}, "\\u0062": 0}'],
  ['repeat before the 17th key', `{"k0": 0, "k0": 1, ${Array.from({ length: 20 }, (_, i) => `"m${i}": ${i}`).join(', ')}}`],
  ['white space', '\t\r\n {\t"a"\t:\r\n [ 1 ,\n\n  2 ] }\r\n\t'],
  ['numbers', '[0, -0, 1.5, -2e10, 3E+4, 5e-3, 123456789012345678901234567890]'],
  ['deep', '['.repeat(1000) + ']'.repeat(1000)],
  ['a value at the depth limit', '['.repeat(1000) + '1' + ']'.repeat(1000)],
];
const BAD = ['', ' ', '[1,]', '{"a":1,}', '{a:1}', "['x']", '[01]', '[1.]', '[.5]', '[1e]', '[-]', 'NaN', '[Infinity]', '"\\x"', '"\\u12G4"',
  '"a\nb"', '"\u0001"', '"open', '[1', '{"a"', '{"a":}', '[1] [2]', 'tru', 'nul', '[true false]', '['.repeat(1002) + ']'.repeat(1002),
  '[1,\u000c2]', '[\u00011]', '[é]', '{"é" 1}', '\ufeff[1]', '[1] x', '["a😀', '{"a": "\\'];

test('the WebAssembly parse equals parseCompact', () => {
  let runs = 0;
  for (const [name, src] of DOCS) runs += same(src, name);
  assert.equal(runs, DOCS.length, 'every document went through the module');
});

test('the WebAssembly parse throws BAIL where parseCompact does', () => {
  for (const s of BAD) {
    const runs = wasmParse.runs;
    assert.equal(outcome(() => parseFast(s)), 'BAIL', JSON.stringify(s.slice(0, 30)));
    assert.equal(outcome(() => parseCompact(s)), 'BAIL');
    assert.equal(wasmParse.runs - runs, 1, `${JSON.stringify(s.slice(0, 30))} went through the module`);
  }
});

test('a text with a lone surrogate is parsed in JS (UTF-8 cannot spell it)', () => {
  for (const s of ['{"\ud800": 1, "\udbff": 2}', '["x\udc00"]']) assert.equal(same(s, JSON.stringify(s)), 0);
});

test('no instance (address space short): the JS parser runs, same tree', () => {
  const Instance = WebAssembly.Instance;
  WebAssembly.Instance = function () { throw new RangeError('Out of memory: Cannot allocate Wasm memory for new instance'); };
  try {
    const n0 = wasmParse.noInstance, src = DOCS.find(([n]) => n === 'generated')[1];
    assert.equal(same(src, 'generated, no instance'), 0);
    assert.equal(outcome(() => parseFast('[1,]')), 'BAIL');
    assert.equal(wasmParse.noInstance - n0, 2);
  } finally { WebAssembly.Instance = Instance; }
});

// every escape JSON has, alone and in pairs (a pair is one char; a lone
// surrogate stays escaped, lowercase), in values and in keys
const ESC = '"\\" \\\\ \\/ \\b \\f \\n \\r \\t \\u0000 \\u001F \\u0041 \\u00e9 \\u4E2D \\u2028 \\ud83d\\ude00 \\uD83D\\uDE00 \\ud83d \\ude00 \\ud83dx \\ud83d\\u0041 \\ude00\\ud83d é😀\\u00e9"';
const FMT = [...DOCS, ['escapes', `{${ESC}: [${ESC}, {"\\u0061": 1, "a\\tb": ${ESC}}], "😀\\n": "x"}`]];
const OPTS = [{ indent: 2 }, { indent: 4 }, { minify: true }];
function sameFormat(c, o, what) {
  const runs = wasmFormat.runs;
  assert.deepEqual(formatFast(c, o), formatCompact(c, o), what);
  return wasmFormat.runs - runs;
}

test('the WebAssembly format equals formatCompact', () => {
  let runs = 0, n = 0;
  // a tree from the JS parser (its text encoded in) and from the module (its
  // UTF-8 copied over from the parse's instance)
  for (const parse of [parseCompact, parseFast]) {
    for (const [name, src] of FMT) for (const o of OPTS) { runs += sameFormat(parse(src), o, `${parse.name}: ${name} ${JSON.stringify(o)}`); n++; }
  }
  assert.equal(runs, n, 'every format went through the module');
});

test('the WebAssembly format of an edited tree (ids out of text order) equals formatCompact', () => {
  let c = parseCompact(generatedDoc()), text = c.text, edits = 0;
  const ins = ['{"n": [1, "é", {"\\u0061": "\\ud83d"}]}', '"x😀"', '[[], {}, -1.5e3]', 'null'];
  for (let i = 0; edits < 40; i++) {
    const id = 1 + ((i * 7919) % (c.len - 1)); // a node not the root
    if (c.type[id] === 1 || c.type[id] === 2) continue; // a scalar
    const s = ins[i % ins.length], from = c.start[id], to = c.end[id];
    text = text.slice(0, from) + s + text.slice(to);
    const got = editCompact(c, text, from, to);
    assert.ok(got && !got.errors, `edit ${i} spliced`);
    c = got; edits++;
    if (edits % 10 === 0) for (const o of OPTS) assert.equal(sameFormat(c, o, `after ${edits} edits ${JSON.stringify(o)}`), 1);
  }
});

test("a load's bytes: decoded as TextDecoder does, parsed from the bytes themselves", () => {
  const enc = (s) => new TextEncoder().encode(s);
  const cat = (...as) => { const o = new Uint8Array(as.reduce((n, a) => n + a.length, 0)); let p = 0; for (const a of as) { o.set(a, p); p += a.length; } return o; };
  const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
  for (const [name, src] of FMT) {
    for (const bytes of [enc(src), cat(bom, enc(src))]) {
      const { text, utf8 } = utf8Text(bytes);
      assert.equal(text, new TextDecoder().decode(bytes), `${name}: the text`);
      assert.ok(utf8, `${name}: valid UTF-8`);
      const runs = wasmParse.runs;
      assert.deepEqual(outcome(() => parseFast(text, utf8)), outcome(() => parseCompact(text)), `${name}: from bytes`);
      assert.equal(wasmParse.runs - runs, 1, `${name}: through the module`);
    }
  }
  // not UTF-8: a lone high byte between ASCII ones -- a Latin-1 file's
  // letter -- is read as Windows-1252 (its letters kept, not U+FFFD), and
  // said so; a run of UTF-8's shape -- an overlong form, a cut char beside
  // good UTF-8 -- is damaged UTF-8: kept UTF-8, the bad bytes U+FFFD (a cut
  // char alone is "é…" in Windows-1252 too: the rest of the file decides)
  {
    const bad = cat(enc('["a'), new Uint8Array([0x80]), enc('"]'));
    const { text, utf8, encoding } = utf8Text(bad);
    assert.equal(utf8, null);
    assert.equal(encoding, 'windows-1252');
    assert.equal(text, new TextDecoder('windows-1252').decode(bad));
    assert.ok(!text.includes('\ufffd'));
    assert.deepEqual(upToLen(parseFast(text, utf8)), upToLen(parseCompact(text)));
  }
  for (const bad of [cat(enc('["naïve", "'), new Uint8Array([0xe4, 0xb8]), enc('"]')), cat(enc('["'), new Uint8Array([0xc0, 0xaf]), enc('"]')), cat(enc('["é ü'), new Uint8Array([0x80]), enc('"]'))]) {
    const m = utf8Text(bad);
    assert.equal(m.utf8, null);
    assert.equal(m.encoding, 'utf-8'); assert.ok(m.badBytes >= 1); assert.equal(m.text, new TextDecoder().decode(bad));
  }
  // (one pair that happens to be UTF-8 among a Windows-1252 text's lone high
  // bytes is not: C9 94 in “CAFÉ”)
  const w = new Uint8Array([0x5b, 0x22, 0x52, 0x65, 0x6e, 0xe9, 0x65, 0x20, 0x4c, 0x65, 0x66, 0xe8, 0x76, 0x72, 0x65, 0x20, 0x93, 0x43, 0x41, 0x46, 0xc9, 0x94, 0x22, 0x5d]);
  assert.equal(utf8Text(w).encoding, 'windows-1252');
  // (two letters side by side, the second no continuation byte -- "ação",
  // "Grüße" in Latin-1 -- are Windows-1252, not UTF-8's damage)
  for (const t of ['{"d":"Informa\xe7\xe3o","w":"Viele Gr\xfc\xdfe"}', '"a\xe7\xe3o"', '{"t":"Caf\xe9\x85","u":"r\xe9sum\xe9\x97final"}', '{"x":"\xc6\xd8\xc5"}']) {
    const b = Uint8Array.from(t, (ch) => ch.charCodeAt(0));
    assert.equal(utf8Text(b).encoding, 'windows-1252', t);
  }
});

test('a large text: the UTF-8 room grows, the most nodes a text can have fit', () => {
  // mostly 3-byte chars: more than 1.5 bytes a char (the first room); and
  // the densest texts, valid or not: two bytes a node (the module's node
  // arrays have room for n/2 + 1024, and no check), empty containers, and
  // 1000 unclosed containers before the values (an error stops it)
  const wide = JSON.stringify({ s: '中'.repeat(70000), list: Array.from({ length: 3000 }, (_, i) => ({ ['中' + i]: [i, '文'] })) });
  const tiny = '[' + Array.from({ length: 60000 }, (_, i) => i % 10).join(',') + ']';
  const empties = '[' + Array.from({ length: 30000 }, (_, i) => (i % 2 ? '[]' : '{}')).join(',') + ']';
  const unclosed = '['.repeat(1000) + '0,'.repeat(30000);
  assert.equal(outcome(() => parseFast(unclosed)), 'BAIL');
  assert.equal(same(empties, 'empties'), 1);
  const lines = '[\n' + Array.from({ length: 60000 }, () => '0').join(',\n') + '\n]';
  // a line or more for every few bytes, and objects with repeated keys after
  // them (the module's key spans sit next to its line starts)
  const dense = '[\n' + Array.from({ length: 30000 }, () => '{"k":\n1,"k":\n\n2}').join(',\n') + '\n]';
  for (const [name, s] of [['wide', wide], ['tiny values', tiny], ['many lines', lines], ['dense lines, repeats', dense]]) assert.equal(same(s, name), 1, name);
  // the formatter's room too (a JS parser's tree: its text encoded in), and its output growing
  for (const [name, s] of [['wide', wide], ['deep', '['.repeat(1000) + '"é"' + ']'.repeat(1000)]]) {
    assert.equal(sameFormat(parseCompact(s), { indent: 4 }, `format ${name}`), 1, `format ${name}`);
  }
});

test('a text with a lone surrogate is formatted in JS', () => {
  for (const s of ['{"\ud800": 1, "a": ["x\udc00"]}']) assert.equal(sameFormat(parseCompact(s), {}, JSON.stringify(s)), 0);
});

test('utf8Text: UTF-16 by its BOM or its zero bytes; a named charset for bytes that are no UTF-8', () => {
  const le = (t) => new Uint8Array(Buffer.from(t, 'utf16le'));
  assert.deepEqual([utf8Text(new Uint8Array([0xff, 0xfe, ...le('{"a":"é"}')])).text, utf8Text(le('{"a":1}')).encoding], ['{"a":"é"}', 'UTF-16LE']);
  assert.equal(utf8Text(new Uint8Array([0xfe, 0xff, ...Buffer.from(le('[1]')).swap16()])).text, '[1]');
  assert.deepEqual([utf8Text(new Uint8Array(Buffer.from('{"n":"\xe9"}', 'latin1')), 'koi8-r').text, utf8Text(new TextEncoder().encode('"é"'), 'iso-8859-1').encoding], ['{"n":"И"}', null]);
});

test('utf8Text: a UTF-8 BOM or charset=utf-8 keeps a damaged file UTF-8', () => {
  const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('{"a": "x'), 0xff, ...new TextEncoder().encode('"}')]);
  const r = utf8Text(bytes);
  assert.deepEqual([r.encoding, r.badBytes, r.text], ['utf-8', 1, '{"a": "x\ufffd"}']);
  const plain = new Uint8Array([...new TextEncoder().encode('{"a": "caf'), 0xe9, ...new TextEncoder().encode('"}')]);
  assert.equal(utf8Text(plain).encoding, 'windows-1252');
  assert.equal(utf8Text(plain, 'utf-8').encoding, 'utf-8');
});

test('utf8Text: UTF-32 with no BOM by its ASCII first character; East Asian bytes read as Windows-1252 name what else they read as', () => {
  const units = (s, le) => { const b = []; for (const c of s) { const cp = c.codePointAt(0); const q = [(cp >>> 24) & 255, (cp >> 16) & 255, (cp >> 8) & 255, cp & 255]; b.push(...(le ? q.reverse() : q)); } return new Uint8Array(b); };
  const s = '{"a":[1,"é"]}';
  assert.deepEqual([utf8Text(units(s, true)).text, utf8Text(units(s, true)).encoding], [s, 'UTF-32LE']);
  assert.deepEqual([utf8Text(units(s, false)).text, utf8Text(units(s, false)).encoding], [s, 'UTF-32BE']);
  const sjis = new Uint8Array([0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0x93, 0xfa, 0x96, 0x7b, 0x8c, 0xea, 0x22, 0x2c, 0x22, 0x62, 0x22, 0x3a, 0x22, 0x83, 0x5c, 0x22, 0x7d]);
  assert.ok(utf8Text(sjis).maybe.includes('Shift_JIS'));
  const latin = new Uint8Array([...Buffer.from('{"n":"Ren'), 0xe9, ...Buffer.from('e"}')]);
  assert.equal(utf8Text(latin).encoding, 'windows-1252'); assert.equal(utf8Text(latin).maybe, undefined);
});

