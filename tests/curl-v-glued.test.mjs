// curl -v of an answer that ends without a line end: its last note stands right after the JSON
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround } from '../js/json-around.js';

const HEAD = '* Connected to example.com (192.0.2.1) port 443 (#0)\n> GET /a HTTP/1.1\n> Host: example.com\n>\n< HTTP/1.1 200 OK\n< Content-Type: application/json\n<\n';
test('curl -v, its note glued to the answer', () => {
  for (const v of ['{"a":1,"b":[2,3]}', '{\n  "a": 1\n}']) for (const n of ['* Connection #0 to host example.com left intact', '* Closing connection 0', '* Closing connection']) {
    const r = jsonAround(`${HEAD}${v}${n}\n`); assert.equal(r && r.text, v, v + n); assert.match(r.what, /HTTP headers.*around it$/);
  }
  assert.equal(jsonAround(`${HEAD}{"a":1}* 5\n`), null);
});
test('the time it takes grows with the text only', () => {
  for (const s of ['}'.repeat(1e5), '} '.repeat(5e4), `}${' '.repeat(1e5)}`, '}* Connection #'.repeat(7e3)]) { const t0 = performance.now(); jsonAround(`x\n{"a":1}${s}`); assert.ok(performance.now() - t0 < 1500, s.slice(0, 9)); }
});
