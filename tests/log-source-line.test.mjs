// Go's log with its file and line, Heroku's with its process, before each line's JSON
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround } from '../js/json-around.js';

test('main.go:20: and app[web.1]: after a time are a log’s', () => {
  const L = ['{"a":1,"b":2}', '{"a":3,"b":4}'];
  for (const f of [(x, i) => `2026/12/28 10:00:0${i} main.go:2${i}: ${x}`, (x, i) => `2026-12-28T10:00:0${i}.123456+00:00 app[web.1]: ${x}`]) {
    assert.equal(jsonAround(L.map(f).join('\n')).text, L.join('\n')); assert.equal(jsonAround(f(L[0], 0)).text, L[0]);
  }
  for (const t of ['2026-12-28 10:00:00: {"a": 1}', '2026-12-28 10:00:00 Oslo: {"a": 1}', '2026-12-28 10:00:00 list[web]: {"a": 1}']) assert.equal(jsonAround(t), null, t);
});
