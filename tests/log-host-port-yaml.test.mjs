// a time and a host's port before a value is a YAML key, no log's source line: its hosts were left out
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround } from '../js/json-around.js';

test('db.example.com:5432: after a time is a key', () => {
  assert.equal(jsonAround('2026-12-28 10:00 db.example.com:5432: {"up":true}\n2026-12-28 10:01 web.example.com:443: {"up":false}\n'), null);
  assert.equal(jsonAround('2026-12-28 host.example.net:80: {"a":1}'), null);
});
test('a source file and its line is a log’s', () => {
  for (const f of ['main.go', 'app.py', 'a-b.ts', 'server.mjs', 'lib.rs', 'x.cpp']) assert.equal(jsonAround(`2026/12/28 10:00:00 ${f}:20: {"a":1}\n2026/12/28 10:00:01 ${f}:21: {"a":2}`).text, '{"a":1}\n{"a":2}', f);
});
