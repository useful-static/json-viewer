// Python's texts joined with +, one of three quotes among them: one text
import test from 'node:test';
import assert from 'node:assert/strict';
import { tripleTexts } from '../js/repair-worker.js';
import { jsonrepair } from '../vendor/jsonrepair.mjs';

const read = (s) => JSON.parse(jsonrepair(tripleTexts(s).text));
test("'''a''' + '''b''' is one text, over lines and with one-quoted ones too", () => {
  for (const [s, x] of [["'''a''' + '''b'''", 'ab'], ["'''a\n''' + 'b'", 'a\nb'], ["'a' +\n '''b\n'''", 'ab\n'], ['"""a"""\n + """b""" # c\n + "c"', 'abc'], ["r'''a\\d''' + u'''\\x41'''", 'a\\dA'], ["'''a''' \\\n + '''b, \"q\": 1'''", 'ab, "q": 1'], ["'it\\'s ' + '''so'''", "it's so"]]) assert.deepEqual(read(`{'x': ${s}, 'n': 1}`), { x, n: 1 }, s);
  assert.deepEqual(read("['''a''' + '''b''', 2]"), ['ab', 2]);
  assert.deepEqual(read("{'''a''' + '''b''': 1, 'c': 2}"), { ab: 1, c: 2 });
});
test('a name, a number or bytes among them, or no text of three quotes: left as they are', () => {
  for (const s of ["{'x': '''a''' + name}", "{'x': name + '''a'''}", "{'x': 1 + '''a'''}", "{'x': '''a''' + b'''b'''}", "{'x': '''a''' + str(1) + '''b'''}", "{'x': 'a' + 'b', 'y': \"it '''s\"}", "{'x': '''a''' + '''b}"]) assert.equal(tripleTexts(s), null, s);
});
test('long chains, whole or broken, in time in step with their length', () => {
  const t = performance.now();
  tripleTexts("['''a'''" + " + '''b,'''".repeat(1e4) + ' + x]'); tripleTexts("['a'" + " + 'b'".repeat(1e4) + " + '''c''']"); tripleTexts("['a' + '''b', ".repeat(1e4)); tripleTexts('["a" + """'.repeat(1e4)); tripleTexts("'a' + 'b, ".repeat(1e4) + "'''");
  assert.ok(performance.now() - t < 1500, String(performance.now() - t));
});
