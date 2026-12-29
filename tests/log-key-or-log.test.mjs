// a time that yaml.js reads as a log's leaves no YAML key: its lines' JSON is read; any other stays YAML
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround } from '../js/json-around.js';
import { sniffYaml, readsLike } from '../js/yaml.js';

const two = (f) => `${f('10:00:00', '{"a":1}')}\n${f('10:00:01', '{"a":2}')}\n`;
test('never both refused as YAML and left unread', () => {
  for (const w of ['db.example.com:5432', 'App.vue:20', 'myapp', 'my.app', 'host app']) for (const f of [(t, j) => `2026-12-28 ${t} ${w}: ${j}`, (t, j) => `2026-12-28T${t}Z ${w}: ${j}`, (t, j) => `Dec 28 ${t} ${w}: ${j}`, (t, j) => `[2026-12-28 ${t}] ${w}: ${j}`]) {
    const t = two(f); if (!sniffYaml(t)) assert.equal(jsonAround(t)?.text, '{"a":1}\n{"a":2}', t); else assert.equal(jsonAround(t), null, t);
  }
});
test('a key stays one', () => {
  for (const t of ['2026-12-28 10:00 db.example.com:5432: {"a":1}\n2026-12-28 10:01 db.example.com:5432: {"a":2}\n', '2026-12-28 10:00:00 myapp: {"a":1}\n', '2026-12-28 10:00:00: {"a":1}\n2026-12-28 10:00:01: {"a":2}\n', '2026-12-28 10:00:00 UTC: {"a":1}\n2026-12-28 10:00:01 UTC: {"a":2}\n']) assert.equal(jsonAround(t), null, t);
});
test('an older terraform’s plan', () => {
  for (const s of ['+', '~', '-/+', '<=']) assert.equal(readsLike(`Terraform will perform the following actions:\n\n  ${s} a_b.c\n      id: <computed>\n`), 'Terraform’s plan', s);
});
