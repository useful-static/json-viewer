// jq 1.7's index of a text counts bytes: said where the filter asks one and a character past ASCII is there
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { countsBytes } from '../js/limits.js';

test('countsBytes: a call of index, rindex or indices, over text past ASCII', () => {
  for (const [f, t] of [['.s | index(",")', '{"s":"añb,c"}'], ['.s[:(.s|rindex(","))]', '{"s":"a\\u00f1,"}'], ['"é,"|indices(",")', '{}']]) assert.equal(countsBytes(f, t), true, f);
  for (const [f, t] of [['.s | index(",")', '{"s":"a,\\u0041"}'], ['.index', '{"index":"é"}'], ['.s | test("index(x)")', '{"s":"é"}'], ['.s # index(",")', '{"s":"é"}'], ['.s | myindex(1)', '{"s":"é"}']]) assert.equal(countsBytes(f, t), false, f);
});
