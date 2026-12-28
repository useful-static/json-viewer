// a file of JSON below lines of keys and values: Repair leaves none of those out of a YAML text, so a paste is named
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround, insideSaid } from '../js/json-around.js';
import { sniffYaml } from '../js/yaml.js';
globalThis.self ??= globalThis; globalThis.WorkerGlobalScope = Object; globalThis.postMessage = () => {};
await import('../js/repair-worker.js');
const repair = (text, around) => new Promise((done) => { globalThis.postMessage = done; self.postMessage = done; self.onmessage({ data: { id: 1, text, around } }); });

test('Repair is named only where it does it', async () => {
  const j = '{"a":1,"b":[1]}'; let paste = 0;
  for (const lead of ['Status: 200 OK\nTime: 35 ms\n\n', 'name: x\nversion: 2\n\n', 'From: ann\nTo: bob\n', '# c\nstatus: ok\ntime: 5\n', 'Result: ok\n', 'Here it is\n', '- one\n- two\n', 'HTTP/1.1 200 OK\nDate: Mon\n\n', '$ curl -s http://example.com\nstatus: ok\ntime: 5 s\n']) {
    const t = lead + j + '\n', yaml = sniffYaml(t), un = jsonAround(t), said = insideSaid(un, yaml); assert.equal(un.text, j);
    if (/Repair leaves/.test(said)) assert.deepEqual(JSON.parse((await repair(t, yaml)).text), JSON.parse(j), t); else { paste++; assert.match(said, /then paste it/); }
  }
  assert.equal(paste, 5);
});
