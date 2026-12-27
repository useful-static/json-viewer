// JSON pasted with something around it (js/json-around.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonAround, holdsJson, jsonIn, repairAround } from '../js/json-around.js';
import { loadYaml, yamlDocument } from '../js/yaml.js';

const P = '{\n  "id": 7,\n  "tags": ["a", "b"]\n}', L = '{"id": 7, "name": "Ann"}';
const num = (f) => P.split('\n').map((l, i) => f(i + 1) + l).join('\n');
const HEAD = 'HTTP/1.1 200 OK\nDate: Sun, 27 Dec 2026 10:00:00 GMT\nContent-Type: application/json\nETag: "abc"\n\n';

test('jsonAround: what copying puts around JSON is taken off, and said', () => {
  for (const [t, want, said] of [
    [`Here is the JSON:\n\n${P}\n\nLet me know.`, P, /Here is the JSON:.*Let me know/], [`The "users" of \`x.json\`, as asked: a, b\n${L}`, L, /words/], [`Sure, here you go\n\n${L}`, L, /Sure/],
    [num((i) => `${i} `), P, /line numbers/], [num((i) => `${i}\t`), P, /line numbers/], [num((i) => `${i}: `), P, /line numbers/], [num(() => '> '), P, /“>” before each line/], [num(() => '| '), P, /“\|” before each line/],
    [`$ curl -s -H "Accept: x/y" 'https://example.com/?a=1&b=2'\n${P}\n$ `, P, /command “\$ curl/], [`curl https://example.com \\\n  -d '{"a":1}'\n${L}\n`, L, /command/], [`[root@web ~]# cat x\n${L}\n[root@web ~]# `, L, /command/], [`ann@web:~$ cat x\n${P}%`, P, /command/],
    [HEAD + P, P, /^the HTTP headers before it$/], [`$ curl -i https://example.com\n${HEAD}${L}`, L, /command.* and the HTTP headers/], [`content-type: application/json\ndate: Sun, 27 Dec 2026\n\n${L}`, L, /HTTP headers/],
    [`2026-12-27T10:00:00Z ${L}`, L, /2026/], [`[2026-12-27 10:00:00] ${L}`, L, /2026/], [`Dec 27 10:00:00 web app[42]: ${L}\n`, L, /app\[42\]/], [`2026-12-27 10:00:00,123 INFO [main] ${L}`, L, /INFO/],
    [`const user = ${P};`, P, /const user =/], ['Response:\n[]', '[]', /Response/],
  ]) for (const crlf of [false, true]) { const c = (s) => (crlf ? s.replace(/\n/g, '\r\n') : s), r = jsonAround(c(t)); assert.ok(r, t); assert.equal(r.text, c(want), t); assert.match(r.what, said, t); }
});

test('jsonAround: YAML, tables, prose and JSON itself are left as they are', () => {
  for (const t of [P, L, `// c\n${P}`, `# c\n${L}`, `---\n${L}`, `a: 1\n---\n${L}`, `!!map\n${L}`, `&x\n${L}`, `--- |\n${L}`, `data: ${L}`, `data:\n  ${L}`, `a:\n  b:\n  ${L}`, `cfg: |\n  ${L}\nb: 1\n`, `- ${L}\n- ${L}`, `2026-12-27 10:00:00: ${L}`,
    'id,data\n1,"{""a"": 1}"\n', 'data,id\n{},1\n[],2\n', 'a,b,c\n[1,2,3]\n', 'id\tj\n1\t{"a":1}\n2\t{"a":2}\n', 'As shown in\n[1]\n', 'See\n[3, 4]\n', `Request:\n${L}\nResponse:\n${L}`, `started\n${L}\n${L}\n`, `"a": 1,\n"b":\n${L}`, 'v: [1,\n[2, "x"]\n', `Here it is:\n{"a": 1,}`, 'a: 1\n{{- if x }}\nb: 2\n{{- end }}', '', ' \n']) assert.equal(jsonAround(t), null, t);
});

test('jsonAround: nothing it takes was YAML without a problem (but a log line, a key of a time and a level)', async () => {
  const Y = await loadYaml();
  const leads = ['a:', 'a: b', 'a: |', 'a: >', '- a', '- a: 1', 'a:\n  b: 1', 'a:\n- b', '? a', 'text', 'two words', '# c\na:', 'a: &x', 'a: !!map', '"a b"', "'a b'", "a: 'it", 'a: [b]', 'a: # c', 'a: b # c', '* x', '*x', '> x', '| x', '%x', '@x'], ind = ['', ' ', '  '];
  let took = 0;
  for (const l of leads) for (const i of ind) for (const nl of ['\n', '\n\n']) for (const b of [L, P, '["x", "y"]']) for (const end of ['', '\n', '\nb: 1', '\nmore']) {
    const t = l + nl + b.replace(/^/gm, i) + end, r = jsonAround(t); if (!r) continue; took++;
    const y = yamlDocument(Y, t), one = JSON.parse(y.text);
    assert.ok(typeof one === 'string' || y.errors.some((e) => e.severity !== 'warning'), JSON.stringify(t) + ' is YAML: ' + y.text);
  }
  assert.ok(took > 100, String(took));
});

test('repairAround: JSON with a problem and something around it; nothing around it, refused', () => {
  const one = (t) => (/,\s*\}$/.test(t) ? { text: t.replace(/,\s*\}$/, '}') } : { error: 'x' });
  for (const t of ['Here it is:\n{"a": 1,}\nBye', HEAD + '{"a": 1,}', '$ cat x\n{"a": 1,}\n', '> {\n>  "a": 1,\n> }']) { const r = repairAround(t, one); assert.deepEqual(JSON.parse(r.text), { a: 1 }, t); assert.match(r.did[0], / left out$/); }
  for (const t of ['a: 1\nb: 2\n{"a": 1,}', 'a: 1\n{{- if x }}\nb: 2\n{{- end }}', 'a: [1\nb: 2', 'data: {"a": 1,}\nb: : 2', '{"a": 1,}']) assert.ok(repairAround(t, one).error, t);
});

test('jsonAround: one of two values is never taken; a long run of spaces costs nothing', () => {
  for (const t of ['$ curl example.com/1\n{ "id": 1 }\n$ curl example.com/2\n{ "id": 2 }', 'POST /a HTTP/1.1\nHost: example.com\n\n{ "name": "Ann" }\n\nHTTP/1.1 201 Created\n\n{ "id": 7 }', 'Names:\n["Ann", "Bo"]\nFirst user:\n{"id": 1}']) assert.equal(jsonAround(t), null, t);
  assert.equal(jsonAround('$ curl -v example.com\n* Connected\n{ [5 bytes data]\n< HTTP/2 200\n<\n{"id": 1}').text, '{"id": 1}');
  const t0 = performance.now(); assert.equal(jsonAround('title:' + ' '.repeat(20000) + '\nb: 1'), null); assert.ok(performance.now() - t0 < 1000);
});

test('jsonAround: words or headers that hold JSON of their own are not left out', () => {
  for (const t of ['INFO: [21605, 2, 3]\n{"id": 1}', 'Request: {"id": 1}\nContent-Type: application/json\n\n{"id": 2}\n', 'Server: x\nDate: y\nBody: ["a"]\n\n{"id": 2}', 'The list of the names that we have so far is:\nNames: ["Ann", "Bo"]\nFirst user:\n{"id": 1}', '2026-12-27 10:00:00 INFO [main] ["a", "b"]\n{"id": 1}']) assert.equal(jsonAround(t), null, t);
  assert.equal(jsonAround('HTTP/2 200\ncontent-type: application/json\nnel: {"report_to":"x"}\nreport-to: {"group":"x"}\n\n{"id": 2}').text, '{"id": 2}');
  assert.equal(jsonAround('Set `{"a": 1}` as here:\n{"id": 2}'), null); // (a brace: as before)
  assert.equal(holdsJson('Use `{"a": 1}` and [1], see {name}:'), false); assert.equal(holdsJson('Request:\n{"id": 1}\n\nResponse:\n'), true); assert.equal(holdsJson('Request:\n{\n  "id": 1\n}\n'), true);
});

test('holdsJson: a piece within a sentence, a command or code is an example; a value of its own is not', () => {
  for (const s of ['The ids [1, 2, 3] are reserved, so:', 'If there is no name, just send {"id": 7}.', 'Sources: [1, 4, 7]', '- tags: ["a"] or ["b"]', '| tags | ["a"] |', 'curl example.com -d \'{"name": "Ann"}\'\n\nResponse:', 'Then data["tags"][0] is "a".']) assert.equal(holdsJson(s, true), false, s);
  for (const s of ['Request: {"id": 1}\n\nResponse:', 'Request:\n{\n  "id": 1\n}\n', '["Ann", "Bo"]\nFirst:']) assert.equal(holdsJson(s, true), true, s);
  assert.equal(jsonIn('If there is no name, just send {"id": 7}.'), '{"id": 7}'); assert.equal(jsonIn('See [1] and `{"a": 1}`:'), '');
  assert.equal(jsonAround('HTTP/2 200\nx-pagination: {"totalCount":50}\n\n{"id": 2}').text, '{"id": 2}');
});

test('jsonIn: the first piece alone, and that there is more', () => {
  assert.equal(jsonIn('I sent {"id": 5} to it.\nAnd {"id": 6} gave nothing.'), '{"id": 5} and more'); assert.equal(jsonIn('with {"a": 1} to {b} in them'), '{"a": 1}');
  assert.equal(holdsJson('Request: {"id": 5,\n "b": 6}\n\nAnswer:', true), true);
});
