import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileIRegexp } from '../js/iregexp.js';

const m = (re, s) => compileIRegexp(re).test(s, true);
const f = (re, s) => compileIRegexp(re).test(s, false);

test('I-Regexp: match is whole-string, search any substring', () => {
  assert.equal(m('a.c', 'abc'), true); assert.equal(m('a.c', 'abcd'), false);
  assert.equal(f('b', 'abc'), true); assert.equal(f('x', 'abc'), false);
  assert.equal(m('', ''), true); assert.equal(f('', 'abc'), true);
  assert.equal(m('a|bc', 'bc'), true); assert.equal(m('(ab)*', 'ababab'), true); assert.equal(m('(ab)*', 'aba'), false);
  assert.equal(m('a{2,3}', 'aaa'), true); assert.equal(m('a{2,3}', 'aaaa'), false); assert.equal(m('a{2,}', 'aaaaa'), true); assert.equal(m('a{2}', 'aa'), true);
  assert.equal(m('a?b+', 'bbb'), true);
});

test('I-Regexp: ^ and $ are characters; "." is not \\n or \\r; classes, escapes, categories', () => {
  assert.equal(f('^ab', 'abc'), false); assert.equal(f('^ab', '^ab'), true);
  assert.equal(m('a$', 'a$'), true); assert.equal(m('a$', 'a'), false);
  assert.equal(m('a.b', 'a\nb'), false); assert.equal(m('a.b', 'a b'), true);
  assert.equal(m('[a-c]+', 'cab'), true); assert.equal(m('[^a-c]', 'd'), true); assert.equal(m('[^a-c]', 'b'), false);
  assert.equal(m('[-a]', '-'), true); assert.equal(m('[a-]', '-'), true);
  assert.equal(m('\\-', '-'), true); assert.equal(m('\\.', '.'), true); assert.equal(m('\\n', '\n'), true);
  assert.equal(m('\\p{Lu}+', 'ABC'), true); assert.equal(m('\\p{Lu}', 'a'), false); assert.equal(m('\\P{L}', '1'), true);
  assert.equal(m('[\\p{N}x]+', '1x2'), true);
  assert.equal(m('😀.', '😀a'), true); assert.equal(m('.', '😀'), true); // (code points, not UTF-16 units)
});

test('I-Regexp: what it is not -- null', () => {
  for (const re of ['\\d', '\\bx', '(a)\\1', '(?=a)', '(?:a)', 'a{3,1}', '[b-a]', '(a', 'a)', '[a', '*a', 'a**', '\\p{Xx}', '\\p{Lx}', 'a{,2}']) assert.equal(compileIRegexp(re), null, re);
});

test('I-Regexp: linear time -- (a+)+ against a long non-match', () => {
  const t0 = performance.now();
  assert.equal(m('(a+)+', 'a'.repeat(5000) + '!'), false);
  assert.equal(f('(a|aa)*b', 'a'.repeat(5000)), false);
  assert.ok(performance.now() - t0 < 2000, `${Math.round(performance.now() - t0)} ms`);
});
