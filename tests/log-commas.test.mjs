// a log whose lines have a comma each is no table; a table with times first is one
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCsv } from '../js/csv-import.js';
import { readsLike, sniffYaml } from '../js/yaml.js';
import { jsonAround, insideSaid } from '../js/json-around.js';
import { repairLines } from '../js/repair-lines.js';

const two = (a, b, t = '2024-01-05 10:00:0') => `${t}0${a}\n${t}1${b}\n`;
test('logs: said as one, no table', () => {
  for (const [a, b] of [[' INFO start, now', ' INFO stop, now'], [' [error] disk full, retrying', ' [error] disk full, giving up'], [' <info> a, b', ' <warn> c, d'], [' app.main INFO start, now', ' app.db WARN slow, again'], [' [main] ERROR no host, port 80', ' [main] INFO ok, done'], [' warn: low, very', ' info: fine, now'], ['Z INFO start; now', 'Z INFO stop; now'], ['.120 INFO a, b=1', '.130 DEBUG c, d=2']]) {
    const t = two(a, b); assert.equal(looksLikeCsv(t), false, t); assert.equal(sniffYaml(t), false, t); assert.equal(readsLike(t), 'a log', t);
  }
});
test('tables with times first', () => {
  for (const [a, b] of [[',ERROR,disk', ',INFO,cpu'], [', ERROR, disk', ', INFO, cpu'], [' Oslo;5', ' Rome;7'], [' ERROR,disk', ' INFO,cpu'], [' ERROR, disk full', ' INFO, all well'], [' UTC,Oslo', ' UTC,Rome'], [' +0100, Oslo', ' +0100, Rome'], [' ERROR disk,5', ' WARN cpu,7'], [' ERROR disk, 5', ' WARN cpu, 7'], [' Info desk, Oslo', ' Info desk, Rome'], [' INFO start\tnow, or then', ' INFO stop\tnow, or then'], [';INFO start, now;x', ';INFO stop, now;y']]) { const t = two(a, b); assert.equal(looksLikeCsv(t), true, t); }
  assert.equal(looksLikeCsv('time,what\n' + two(' INFO start, now', ' INFO stop, now')), true); // (under a header)
});
test('what is no table is said to be a log: one rule, the same in both files', () => {
  for (const l of ['2024-01-05 10:00:00,123 - app - INFO - start', 'Dec 28 10:00:00 host app[42]: start, now', '2024-01-05 10:00:00 VERBOSE start, now', '2024-01-05 10:00:00,123Z INFO start', '2024/01/05 10:00:00 ERROR start, now', '2024/01/05 10:00:00 [error] 7#7: start, now']) {
    const t = `${l}\n${l}\n`; assert.equal(looksLikeCsv(t), false, t); assert.equal(sniffYaml(t), false, t); assert.equal(readsLike(t), 'a log', t);
  }
});
test('docker compose saved to a file is no table, a table of | is one', () => {
  const t = 'web-1  | {"a":1,"b":2}\nweb-1  | {"a":3,"b":4}\n'; assert.equal(looksLikeCsv(t), false); assert.match(insideSaid(jsonAround(t)), /^this text holds JSON, with .*[^,] — Repair leaves that out$/);
  assert.equal(looksLikeCsv('id | v, w\nab | 1, 2\n'), true); assert.equal(looksLikeCsv('sku-1 | [red, big]\nsku-2 | [blue, small]\n'), true);
});
test('texts: a line that cannot be mended is its text, the others stay', () => {
  const one = (s) => ({ text: s.replace(/,}$/, '}') }), r = repairLines('[{"a":1},\n/* cut,\n{"a":2,}\n]', one, () => [], true);
  assert.deepEqual(JSON.parse(r.text), [{ a: 1 }, '/* cut', { a: 2 }]);
});
