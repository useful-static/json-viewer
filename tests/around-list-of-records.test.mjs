// words, headers or a command around a list that begins [{ -- on one line, as most servers send it
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround } from '../js/json-around.js';

test('[{…}] below something is taken as {…} is', () => {
  const A = '[{"id":1,"n":"a"},{"id":2,"n":"b"}]';
  for (const t of [`HTTP/1.1 200 OK\nContent-Type: application/json\n\n${A}\n`, `$ curl -s https://example.com/a\n${A}\n`, `Response:\n${A}`, `Here it is:\n\n${A}\n\nHope it helps`]) { const r = jsonAround(t); assert.equal(r && r.text, A, t); }
});
test('templates and tables are left', () => {
  for (const t of ['Hello\n{{ name }}\n', 'Hello\n{% if a %}\n{% endif %}\n', 'Hello\n[{{ a }}]\n', 'a,b\n[{x},2]\n']) assert.equal(jsonAround(t), null, t);
});
