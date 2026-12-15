import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bareWords } from '../js/limits.js';

test('Repair note: only NaN, Infinity and undefined standing bare count', () => {
  const cases = [
    ['{"a": undefined, "s": "undefined behaviour"}', { nan: false, undef: true }],
    ["{'s': 'is undefined here', 'b': 1,}", { nan: false, undef: false }],
    ['{"a": 1, // undefined behaviour\n "b": 2,}', { nan: false, undef: false }],
    ['{"a": 1, /* NaN */ "b": 2,}', { nan: false, undef: false }],
    ["{a: 'NaN', b: undefined}", { nan: false, undef: true }],
    ['{"s": "x\nNaN y", "b": NaN}', { nan: true, undef: false }],
    ['[1, -Infinity, 2,]', { nan: true, undef: false }],
    ['{"NaNa": 1, "x": isNaN, "undefinedX": 2, myundefined: 3}', { nan: false, undef: false }],
    ['{"q": "say \\"NaN\\" now", "z": 1,}', { nan: false, undef: false }],
  ];
  for (const [t, want] of cases) assert.deepEqual(bareWords(t), want, t);
});
