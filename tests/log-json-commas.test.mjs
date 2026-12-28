// JSON behind words on every line, its keys alike, is no table cut at its commas
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCsv, csvToJson } from '../js/csv-import.js';

const rows = (f) => [1, 2, 3].map((i) => f(i, `{"level":"info","msg":"m${i}","n":${i}}`)).join('\n') + '\n';
test('a log of JSON with the same keys on every line', () => {
  for (const f of [(i, x) => `2026-12-28T10:00:0${i}.123456789Z ${x}`, (i, x) => `2026/12/28 10:00:0${i} got ${x}`, (i, x) => `web  | ${x}`, (i, x) => `I1228 10:00:0${i}.123456       1 main.go:42] ${x}`,
    (i) => `INFO:root:{'a': ${i}, 'b': 2}`, (i) => `${i}|{"a":{"b":${i}},"c":[1,2]}`, (i, x) => `[2026-12-28 10:00:0${i}] local.INFO: got ${x} []`]) for (const pipe of [false, true]) assert.equal(looksLikeCsv(rows(f), pipe), false, rows(f));
});
test('tables with braces stay tables', () => {
  for (const t of ['Ann {"a":1},{"b":2}\nBob {"a":3},{"b":4}\n', 'name,note\nAnn {x,y}\nBob {z,w}\n', 'id,doc\n1,"{""a"":1,""b"":2}"\n2,"{""a"":3,""b"":4}"\n', 'a {x},1\nb {y},2\n']) assert.equal(looksLikeCsv(t), true, t);
  assert.equal(csvToJson('name,note\nAnn {x,y}\n').rows, 1);
});
test('the time it takes grows with the text only', () => {
  for (const c of [' '.repeat(1e5), 'x'.repeat(1e5), 'x{'.repeat(5e4), 'x{"'.repeat(3e4), `x{"${' '.repeat(1e5)}`, `x ${'}'.repeat(1e5)}`]) {
    const t0 = performance.now(); looksLikeCsv(`x${c},b\ny${c},d\n`); assert.ok(performance.now() - t0 < 1500, c.slice(0, 9));
  }
});
