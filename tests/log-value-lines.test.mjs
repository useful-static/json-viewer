// one JSON value over several lines, a log's name or time before each
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround, repairAround } from '../js/json-around.js';

const V = { a: 1, b: ['x', { c: null }] }, P = JSON.stringify(V, null, 2).split('\n');
test('a value over lines, each with the log’s start', () => {
  for (const lead of ['web-1  | ', '[pod/web-1/app] ', '2026-12-28T10:00:01.1234567Z ', 'web-1  | 2026-12-28T10:00:01.1Z ']) for (const e of ['\n', '\r\n']) {
    const t = P.map((l) => lead + l).join(e) + e, r = jsonAround(t);
    assert.ok(r, t); assert.deepEqual(JSON.parse(r.text), V); assert.match(r.what, /^the log’s start \(“.*”\) before each line$/); assert.deepEqual(JSON.parse(repairAround(t, () => ({ error: 'no' })).text), V);
  }
});
test('not of two names, with other lines among them, or of JSON without a start', () => {
  for (const t of [P.map((l, i) => `${i % 2 ? 'db-1' : 'web-1'}  | ${l}`).join('\n'), `web-1  | started\n${P.map((l) => `web-1  | ${l}`).join('\n')}`, P.join('\n'), P.map((l) => ` ${l}`).join('\n')]) assert.equal(jsonAround(t), null, t);
});
test('the time it takes grows with the text only', () => {
  for (const l of ['a'.repeat(1e5), '1'.repeat(1e5), `a${' '.repeat(1e5)}`, `[pod/${'x'.repeat(1e5)}`, 'a | {\n'.repeat(2e4), `a | {\na | ${' '.repeat(1e5)}x`]) { const t0 = performance.now(); jsonAround(l); assert.ok(performance.now() - t0 < 1500, l.slice(0, 9)); }
});
