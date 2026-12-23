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
