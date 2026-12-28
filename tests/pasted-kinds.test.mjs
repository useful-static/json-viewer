// Texts as they are copied from logs, consoles, shells and other languages: read where one reading is sure, else as they were
import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround } from '../js/json-around.js';
import { nearJson } from '../js/near-json.js';
import { sniffYaml } from '../js/yaml.js';

const got = (t) => { const r = jsonAround(t); return r && (r.text.includes('\n') ? r.text.split('\n').map((l) => JSON.parse(l)) : JSON.parse(r.text)); };
const near = (t) => JSON.parse(nearJson(t).text);
test('a log, an event stream, a console, a command: the JSON in it', () => {
  for (const [t, want] of [
    ['web-1  | {"a":1,"n":1}\nweb-1  | {"a":2,"n":1}', [{ a: 1, n: 1 }, { a: 2, n: 1 }]],
    ['data: {"a":1}\n\ndata: {"a":2}\n\ndata: [DONE]\n', [{ a: 1 }, { a: 2 }]],
    ['(3) [1, 2, 3]', [1, 2, 3]], ['while(1);{"a": 1}', { a: 1 }],
    ["export C='{\"a\": \"it'\\''s\"}'", { a: "it's" }], ["JSON.parse('{\"a\": \"x\\\\ny\"}')", { a: 'x\ny' }],
    ["curl http://127.0.0.1/x -d '{\"a\": 1}' |\n  jq .", { a: 1 }],
    ["curl -X POST http://127.0.0.1/ -H 'x: y' -d '{\"a\": 1}'", { a: 1 }],
  ]) assert.deepEqual(got(t), want, t);
});
test('YAML, tables and code of other kinds stay what they are', () => {
  for (const t of ['data: {"a": 1}\nid: 3', '%YAML 1.2\n---\na: 1', 'a: 1\nb: {"c": 2}', 'name | v\nx | {"a":1}', "x = JSON.parse('{\"a\":1}').a", "A='{\"a\":1}'\nB=2", 'web | {"a":1}\nplain line']) assert.equal(got(t), null, t);
  for (const t of ['%YAML 1.2\n---\na: 1\n', 'data: {"a": 1}\nid: 3\n', 'Out: 3\nMap: 2\n']) assert.equal(sniffYaml(t), true, t);
});
test('a command with more than its one body, tables of ids: as they were', () => {
  const U = "curl http://127.0.0.1/x -d '";
  for (const t of [U + '{"a": 1}\'\nUnauthorized', U + '{"a": 1}\' -d c=1', U + '{"a": "\'"$X"\'"}\'', '1001|{"a":1}\n1002|{"a":2}', "s = '{\"a\": \"x\\\\ny\"}'"]) assert.equal(got(t), null, t);
  assert.match(jsonAround('api  | {"a":1}\ndb   | {"a":2}').what, /api.*db/); // (each name said)
});
test('words of other languages are said and read, a wrong one is not', () => {
  assert.deepEqual(near('{a:!0,b:!1,c:void 0}'), { a: true, b: false, c: null }); assert.match(nearJson('{a:!0}').did.join(), /!0 became true/);
  assert.deepEqual(near("{'a': np.int64(1), 'b': b'x\\'y\"'}"), { a: 1, b: 'x\'y"' });
  assert.equal(nearJson("{'a': b'\\x00'}"), null); // (no text)
});
