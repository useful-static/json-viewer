// docker compose logs -t, kubectl logs --prefix --timestamps: a name and a time before each line's JSON
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround, repairAround } from '../js/json-around.js';

const L = ['{"a":1,"b":2}', '{"a":3,"b":4}'], none = () => ({ error: 'no' });
test('a name, then a time, before each line', () => {
  for (const [n, z] of [['web-1  | ', 'Z'], ['[pod/web-1/app] ', 'Z'], ['[pod/web-1/app] ', '+01:00']]) {
    const t = L.map((x, i) => `${n}2026-12-28T10:00:0${i}.123456789${z} ${x}`).join('\n') + '\n', r = jsonAround(t);
    assert.equal(r && r.text, L.join('\n'), t); assert.match(r.what, /^the log’s start \(“/); assert.deepEqual(JSON.parse(repairAround(t, none).text), L.map((x) => JSON.parse(x)));
  }
  const two = jsonAround(`web-1  | 2026-12-28T10:00:00Z ${L[0]}\ndb-1   | 2026-12-28T10:00:01Z ${L[1]}\n`); assert.match(two.what, /not the same on all \(“web-1/);
  assert.equal(jsonAround(`web-1  | 2026-12-28T10:00:00Z started\nweb-1  | 2026-12-28T10:00:01Z ${L[1]}\n`), null);
  assert.equal(jsonAround(`web-1  | 2026-12-28 ${L[0]}\nweb-1  | 2026-12-29 ${L[1]}\n`), null);
});
