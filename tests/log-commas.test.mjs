// a log whose lines have a comma each is no table; a table with times first is one
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeCsv } from '../js/csv-import.js';
import { readsLike, sniffYaml } from '../js/yaml.js';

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
