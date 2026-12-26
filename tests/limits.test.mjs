import { test } from 'node:test';
import assert from 'node:assert/strict';
import { repairNote } from '../js/limits.js';
import { jsonrepair } from '../vendor/jsonrepair.mjs';

test('Repair note: said by the text before and after the repair', () => {
  const cases = [
    ['{"a": undefined, "s": "undefined behaviour"}', { nan: false, undef: true }],
    ["{'s': 'is undefined here', 'b': 1,}", { nan: false, undef: false }],
    ['{"a": 1, // undefined behaviour\n "b": 2,}', { nan: false, undef: false }],
    ['{"a": 1, /* NaN */ "b": 2,}', { nan: false, undef: false }],
    ["{a: 'NaN', b: undefined}", { nan: false, undef: true }],
    ['{"s": "x\nNaN y", "b": NaN}', { nan: true, undef: false }],
    ['[1, -Infinity, 2,]', { nan: true, undef: false }],
    ['{"q": "say \\"NaN\\" now", "z": 1,}', { nan: false, undef: false }],
    ['{"a": "abc\n, "b": NaN}', { nan: true, undef: false }],
    ['{“s”: “say NaN now”, "b": 1}', { nan: false, undef: false }],
    ['{"s": `is undefined`, "b": 1,}', { nan: false, undef: false }],
    ['{"a": éNaN}', { nan: false, undef: false }],
    ['{"a": , "s": "undefined"}', { nan: false, undef: false }],
  ];
  for (const [t, want] of cases) { const { nan, undef } = repairNote(t, jsonrepair(t)); assert.deepEqual({ nan, undef }, want, t); }
});

// (a cut-off text closed, and comments taken out: said -- Repair said only "repaired")
// (a number JSON has not -- 01234, a lone -, 2e, 1. -- written as the repairer read it: said)
test('Repair note: numbers JSON does not allow', () => {
  for (const [s, n] of [['{"zip":01234,"b":1,}', 1], ['{"a":-,"b":2}', 1], ['[2e, 1.]', 2], ['{"a":-1.5e3,"b":0,}', 0], ['{"d":"01234",}', 0], ['// 007\n{"a":1,}', 0], ['[-Infinity,]', 0], ['[1,-\n2]', 1], ['[- 1]', 1], ['# version 1.2.3, build 007\n{"a":1,}', 0], ['{01: 1,}', 0], ['[192.0.2.1,]', 0], ['[555-123-4567,]', 0], ['{"color": #fff, "n": 01}', 1], ['[-.5]', 1], ['[1.e5]', 1], ['[a - b]', 0], ['{- : 1}', 0], ['[-Infinity,]', 0]]) assert.equal(repairNote(s, jsonrepair(s)).badNums, n, s);
});

test('Repair note: a text that ended early, and comments', () => {
  const pick = (t) => { const { cut, comments } = repairNote(t, jsonrepair(t)); return { cut, comments }; };
  assert.deepEqual(pick('{"a":[1,2,{"b":"hel'), { cut: true, comments: false });
  assert.deepEqual(pick('{"a":1,"b'), { cut: true, comments: false });
  assert.deepEqual(pick('{"a": 1, // note\n "b": 2,}'), { cut: false, comments: true });
  assert.deepEqual(pick('{"u": "http://x/*y", "b": 2,}'), { cut: false, comments: false });
  assert.deepEqual(pick('[1, 2,]'), { cut: false, comments: false });
});

// (a '…' string read as a string: "//" or "{[" inside one is no comment and nothing open)
test('repairNote: single-quoted strings are strings', () => {
  const pick = (t) => { const { cut, comments } = repairNote(t, jsonrepair(t)); return { cut, comments }; };
  assert.deepEqual(pick("{'u':'http://x.y/z', 'b':1,}"), { cut: false, comments: false });
  assert.deepEqual(pick("{'s':'{[', 'b':1,}"), { cut: false, comments: false });
  assert.deepEqual(pick("{'s':'it\\'s // ok', 'b':1}"), { cut: false, comments: false });
  assert.deepEqual(pick("{'s':']}', 'b':[1,2,"), { cut: true, comments: false });
});

// (an apostrophe in a word, a backtick string, # (data to jsonrepair), a string after a comment or a value)
test('repairNote: apostrophes in words, backticks, # comments', () => {
  const pick = (t) => { const { cut, comments } = repairNote(t, jsonrepair(t)); return { cut, comments }; };
  assert.equal(pick("[it's, 1,]").cut, false);
  assert.equal(pick("{a:`it's`, b:1,}").cut, false);
  assert.deepEqual(pick('{"a":1, # it\'s\n "b":2}'), { cut: false, comments: false });
  assert.equal(pick("[ // c\n '[x', 1]").cut, false);
  assert.equal(pick("[ /* c */ '{x', 1]").cut, false);
  assert.equal(pick("[1 'x[', 2]").cut, false);
  assert.equal(pick("{'a':'x', 'b':[1,").cut, true);
});

// (a letter, a combining mark or an emoji before ' : in a word; a digit or _ : a string starts, as jsonrepair reads it)
test('repairNote: words with marks and emoji; digits and _ before a quote', () => {
  const pick = (t) => repairNote(t, jsonrepair(t)).cut;
  for (const t of ["[\u{1F600}'s, 1,]", "[cafe\u0301's, 1,]", "[a_']', 1]", "[12'x]', 1]"]) assert.equal(pick(t), false, t);
});

// (Repair's quotes round a bare last value, a trailing comma or ... dropped: no cut; a comment's // inside the last string: no cut)
test('repairNote: ordinary fixes are no cut-off; true cut-offs are', () => {
  const cut = (t) => repairNote(t, jsonrepair(t)).cut;
  for (const t of ['["a","b",]', '{"a":"b",}', '[NaN, Infinity]', '[a, b, c]', "{a: 1, b: 'x',}", '["a","b",...]', '[\u201ca\u201d]', '// c\n{"a": "x // y"}', '[1] /* c */ // d', 'cb({"a":1});', '{"a":1}\n{"b":2}', '{"a":{"b":1},}', '[[1],]', '[{"a":1},]', '{"a":[1]//c\n}', '[[1] /* c */]']) assert.equal(cut(t), false, t);
  for (const t of ['{"a":"x', '[1,2,', '"abc', '[1, // c', '{"a":["x']) assert.equal(cut(t), true, t);
});

test('usesEnv: the builtins, not a field, a key, a string or a comment', async () => {
  const { usesEnv } = await import('../js/limits.js');
  for (const f of ['env', '$ENV.PATH', '[env]', '[$ENV]', '"\\(env.HOME)"', '"x \\(env)"', '@base64 "\\($ENV.HOME)"', '{a:env}', '{a: $ENV}', 'def f:env; f', '[input_filename]', 'env.X // "y"', '(env)', 'try env', '[1, env, 2] | length', '.a, env, .b', '(1, env, 2)', '[.a, $ENV, .b]', '{a: 1, $ENV} | keys', '{$ENV}'])
    assert.equal(usesEnv(f), true, f);
  for (const f of ['.env', '.env.HOME', '.config.env', '.["env"]', '"env"', '{env: 1}', '{env}', '{a: 1, env}', 'has("env")', '"input_filename"', '# env\n1', '.environment', '. as $env | 1', '$__loc__', 'select(.name == "env")'])
    assert.equal(usesEnv(f), false, f);
});

test('repairNote badNums: each rewrite of a number counted where it is, not hidden by the same spelling elsewhere', () => {
  const n = (t) => repairNote(t, jsonrepair(t)).badNums;
  for (const [t, want] of [
    ['{"id": "007", "n": 007}', 1], ['{"n": 007, "id": "007"}', 1], ['{"zip": 01234} /* "01234" */', 1], ['{"ver": "5.0", "n": 5.}', 1],
    ['{"v": "2e0", "w": 2e}', 1], ['{"note": "use -0 here", "a": -}', 1], ['["000123","000124",01,]', 1], ['build v1.0, 2.0 ok\n[2.,]', 1],
    ['[0x1F, 2,]', 0], ['[-0x1F, 2,]', 0], ['{"a": 0X1f,}', 0], // (hex: its own note)
    ['{"zip": "01234', 0], ['["5', 0], ['{"a": \'7', 0], ['{"a": "5\n}', 0], // (a string cut short was always text)
    ['{"a": 1.0, "b": -0, "c": 2e0,}', 0], ['{"007": 007}', 1],
  ]) assert.equal(n(t), want, t);
});

test('repairNote badNums: strings end where the repairer ends them; one change counted once; a long shared start and end', () => {
  const n = (t) => repairNote(t, jsonrepair(t)).badNums;
  for (const [t, want] of [
    ['{"h": "5" tall", "n": 1.0,}', 0], ['{"a": "he said "hi", "n": 2.0, "m": -0,}', 0], ['["abc, 1.0]', 0], ['{"a": `x\ny`, "b": 1.0,}', 0], ['{a: \u2018x, n: 2.0}', 0],
    ['[-, "007", -0]', 1], ['{"a": 1., "b": "007", "c": 1.0}', 1], ['[' + '2, # 9.0\n'.repeat(260) + '1.0,]', 0], ['{"h": "5" tall", "n": 1.}', 1],
  ]) assert.equal(n(t), want, t);
  const items = Array.from({ length: 4000 }, (_, i) => `{"id":"${String(i).padStart(6, '0')}","v":${i % 7 ? '1.0' : '-0'}}`).join(',\n');
  for (const [t, want] of [['[' + items + ', 1.]', 1], ['[01, ' + items + ']', 1], ['[01, ' + items + ', 2.,]', 2], ['[' + items + ',]', 0]]) assert.equal(n(t), want, t.slice(0, 20));
});

test('repairNote badNums: the repairer\'s other spaces after a quote, and an unquoted string read whole', () => {
  const n = (t) => repairNote(t, jsonrepair(t)).badNums;
  for (const [t, want] of [['["a"\u00a0, "007", 1.0, -0]', 0], ['["a"\u2003, 1., "007"]', 1], ['[# 1.0\n2.0, 1.0]', 0], ['[# -0\n1.0, 2., -0]', 1],
    ['[@ 1.0, 2.]', 1], ['[$x 1.0, 2.]', 1], ['[*1.0*, 2.]', 1], ['[1.0 = 2.]', 0]]) assert.equal(n(t), want, t);
});
