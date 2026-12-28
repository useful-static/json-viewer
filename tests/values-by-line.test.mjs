// what a large text under Repair is: values one line after another (repaired), or a table (refused, kept as rows)
import test from 'node:test';
import assert from 'node:assert/strict';
import { valuesByLine } from '../js/csv-import.js';

const twice = (a, b = a) => `${a}\n${b}\n${b}`;
test('tuples, a list\'s inside and an object\'s inside are values', () => {
  for (const l of ["(1, 'a', None),", "(0, 'person 0', None),  # row", '1, 2, 3,', "'abc', 'def',", "'it\\'s 0', 'x0',", "+0, .5, 'x',", 'NaN, 0, -Infinity,', '"a": 1, "b": 2,', '  "x", "y",', '[1, 2],']) assert.equal(valuesByLine(twice(l)), true, l);
});
test('a table is none, its rows ending in a comma or not', () => {
  for (const [a, b] of [['id,name,city', '0,person 0,Paris'], ['id,name,city,', '0,person 0,Paris,'], ['Report,,', 'id,name'], ['(id),name,city', '0,Ann,Rome'], ['(12),name,city', '(0),Ann,Rome'], ['"id","name","city",', '0,person 0,Paris,'], ['2021,2022,2023,', 'Ann,Rome,x,'], ["(0, 'a', None)", "(1, 'b', None)"]]) assert.equal(valuesByLine(twice(a, b)), false, a);
});
