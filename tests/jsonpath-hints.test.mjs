// what a refused JSONPath is told to write instead is itself a JSONPath
import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonPath } from '../js/jsonpath.js';

const said = (q) => { try { jsonPath([{ a: [] }], q); return null; } catch (e) { return e.message; } };
test('compared with [] or {}: no [*] offered, length() named', () => {
  for (const q of ['$[?@.a==[]]', '$[?@.a == []]', '$[?(@.a!=[])]', '$[?@.a=={}]', '$[?@.a==[ ]]']) { const m = said(q); assert.match(m, /length\(…\) == 0/, q); assert.doesNotMatch(m, /\[\*\]/, q); }
  assert.deepEqual(jsonPath([{ a: [] }, { a: [1] }], '$[?length(@.a) == 0]').map((m) => m.path), ['$[0]']);
});
test('the [*] form is offered only where it is read', () => {
  assert.match(said('$.a[]'), /not \[\]: \$\.a\[\*\]$/);
  assert.match(said('$.a[].b['), /not \[\]$/);
});
test('the script form of the last item', () => {
  assert.match(said('$..book[(@.length-1)]'), /counted from the end it is \[-1\] here$/);
  assert.match(said('$..book[( @.length - 2 )].x'), /\[-2\] here$/);
  assert.doesNotMatch(said('$..book[(@.size-1)]'), /counted/);
  const s = performance.now(); said('$' + '[ ( '.repeat(5e4)); said('$[?@.a==' + ' '.repeat(2e5)); assert.ok(performance.now() - s < 1000);
});
