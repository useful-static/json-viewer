// a file holding JSON with something around it: the way to it is said, and Repair is named only where it gives what a paste would
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround, insideSaid } from '../js/json-around.js';
globalThis.self ??= globalThis; globalThis.WorkerGlobalScope = Object; globalThis.postMessage = () => {};
await import('../js/repair-worker.js');
const repair = (text) => new Promise((done) => { globalThis.postMessage = done; self.postMessage = done; self.onmessage({ data: { id: 1, text } }); });

test('Repair gives what a paste opens, where it is named', async () => {
  const bodies = ['{"a":1,"b":[1,2,{"c":null}]}', '{\n  "a": "x, y",\n  "b": [1, 2, 3]\n}', '[{"id":1},{"id":2}]', '[\n  "a",\n  "b"\n]', '{"s":"it\'s # no // comment","t":"```"}'], n = (s) => s.split('\n').map((l, i) => `${i + 1} ${l}`).join('\n');
  const around = [(s) => `$ curl -s http://example.com/x\n${s}\n`, (s) => `const x = ${s};\n`, (s) => `module.exports = ${s}`, (s) => `data = ${s}`, (s) => `2026-12-28 10:00:00 INFO got ${s}`, (s) => `Out[3]: ${s}`, (s) => `\u25b6 ${s}`, (s) => `while(1);${s}`, (s) => `Here is the answer\n${s}\nThat is all\n`, (s) => `HTTP/1.1 200 OK\nContent-Type: application/json\n\n${s}`, (s) => `ann@host:~$ cat x\n${s}\nann@host:~$ `, n];
  let said = 0;
  for (const b of bodies) for (const f of around) {
    const t = f(b), un = jsonAround(t), s = un && insideSaid(un); if (!s) continue;
    said++; assert.match(s, /Repair leaves that out$/); const r = await repair(t); assert.deepEqual(JSON.parse(r.text), JSON.parse(un.text), t);
  }
  assert.ok(said > 45, String(said));
});
test('where Repair does not: a paste', () => {
  const j = '{"a":1}';
  assert.match(insideSaid({ text: j, what: 'the words and the ``` code fence around it' }), /then paste it: a paste leaves that out$/);
  assert.match(insideSaid({ text: j, what: 'the window.app.cb( … ) call around it' }), /then paste it/);
  assert.match(insideSaid({ text: j, what: 'the cb( … ) call around it' }), /Repair leaves that out$/);
  assert.match(insideSaid({ text: j, what: 'the ``` code fence around it' }, true, false), /then paste it.*opens it as JSON$/);
  for (const what of ['the ``` code fence around it', "the )]}' prefix before it", 'the cb( … ) call around it']) assert.match(insideSaid({ text: j, what }, true), /then paste it/); // (a file named .yaml: its Repair knows none of these)
  assert.match(insideSaid({ text: j, what: 'the HTTP headers before it' }, true), /Repair leaves that out$/);
  assert.match(insideSaid({ text: '{"a":1}\n{"a":2}', what: 'the log’s start before each line' }), /Repair/);
  assert.equal(insideSaid({ text: '{"a":1,}', what: 'the ``` code fence around it' }), '');
  assert.equal(insideSaid({ text: 'a: 1\nb: 2', what: 'the ``` code fence around it' }), '');
});
