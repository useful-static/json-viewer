// what Search says beside "no match" (fuzzy.js noMatchHint)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noMatchHint } from '../js/fuzzy.js';

test('a query of no key or value says what to try; a plain word nothing', () => {
  const says = (re, ...qs) => { for (const q of qs) assert.match(noMatchHint(q), re, q); };
  says(/JSONPath/, 'server.port', '$.a[0]', '$', '/server/port', 'a[0]', 'see.example.org', 'https://example.com/a');
  says(/key or the value alone/, 'name: Ann', '"name":"Ann"', '"name": "Ann"', 'port=8080', 'full name: Ann Lee');
  says(/without them/, '"Ann"', "'name'", '"Ann Lee"');
  says(/without the commas/, '1,234', '-1,234,567.50');
  says(/order typed/, 'lee ann', 'Hello, World');
  for (const q of ['zzz', '2.75', '-5', '10:30', '2026-12-27T10:00', '27/12/2026', '2026-12-27', '"', 'x'.repeat(5000)]) assert.equal(noMatchHint(q), '', q.slice(0, 20));
});
test('a long query is read fast', () => {
  let best = Infinity; // (of five: a busy machine's pause is not the reader's)
  for (let k = 0; k < 5; k++) { const t = performance.now(); for (const q of ['a '.repeat(1e6), '"' + ' '.repeat(1e6), '1,'.repeat(1e6)]) noMatchHint(q); best = Math.min(best, performance.now() - t); }
  assert.ok(best < 200);
});
