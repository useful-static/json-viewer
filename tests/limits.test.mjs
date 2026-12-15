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
  for (const [t, want] of cases) assert.deepEqual(repairNote(t, jsonrepair(t)), want, t);
});
