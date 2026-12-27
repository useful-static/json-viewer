import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonPath } from '../js/jsonpath.js';
import { diff, diffPreview } from '../js/diff.js';
import { collectTexts, resultDocument } from '../js/tree-query.js';
import { parse } from '../js/json-parse.js';
import { jqMessage, jqHint } from '../js/jq-worker.js';

const doc = { a: { b: 7 }, items: [{ name: 'x', status: 'ok' }, { name: 'y', status: 'warn' }, { name: 'z', status: 'ok' }], n: [10, 20, 30, 40] };

test('jsonPath child and index', () => {
  assert.deepEqual(jsonPath(doc, '$.a.b').map((m) => m.value), [7]);
  assert.deepEqual(jsonPath(doc, '$.n[1]').map((m) => m.value), [20]);
  assert.deepEqual(jsonPath(doc, '$.n[-1]').map((m) => m.value), [40]);
  assert.deepEqual(jsonPath(doc, "$['a']['b']").map((m) => m.value), [7]);
});

test('jsonPath wildcard and recursive descent', () => {
  assert.deepEqual(jsonPath(doc, '$.items[*].name').map((m) => m.value), ['x', 'y', 'z']);
  assert.deepEqual(jsonPath(doc, '$..name').map((m) => m.value), ['x', 'y', 'z']);
  assert.deepEqual(jsonPath(doc, '$.n[*]').map((m) => m.value), [10, 20, 30, 40]);
});

test('jsonPath slice', () => {
  assert.deepEqual(jsonPath(doc, '$.n[1:3]').map((m) => m.value), [20, 30]);
  assert.deepEqual(jsonPath(doc, '$.n[0:4:2]').map((m) => m.value), [10, 30]);
});

test('jsonPath filter', () => {
  assert.deepEqual(jsonPath(doc, "$.items[?(@.status=='ok')].name").map((m) => m.value), ['x', 'z']);
  assert.deepEqual(jsonPath(doc, '$.items[?(@.name)]').length, 3);
});

test('jsonPath no match returns empty', () => {
  assert.deepEqual(jsonPath(doc, '$.nope'), []);
  assert.deepEqual(jsonPath(doc, '$.n[99]'), []);
});

test('diff identical is empty', () => {
  assert.deepEqual(diff({ a: 1 }, { a: 1 }), []);
  assert.deepEqual(diff([1, 2], [1, 2]), []);
});

test('diff object add/remove/change', () => {
  const d = diff({ a: 1, b: 2 }, { a: 9, c: 3 });
  const by = Object.fromEntries(d.map((x) => [x.path, x.kind]));
  assert.equal(by['$.a'], 'changed');
  assert.equal(by['$.b'], 'removed');
  assert.equal(by['$.c'], 'added');
});

test('diff array add/remove/change', () => {
  const d = diff([1, 2, 3], [1, 5]);
  const by = Object.fromEntries(d.map((x) => [x.path, x.kind]));
  assert.equal(by['$[1]'], 'changed');
  assert.equal(by['$[2]'], 'removed');
  const d2 = diff([1], [1, 2]);
  assert.equal(d2[0].kind, 'added');
});

test('diff aligns arrays: an insertion or a removal is one change', () => {
  const big = Array.from({ length: 1000 }, (_, i) => i);
  assert.deepEqual(diff(big, [-1, ...big]).map((x) => `${x.kind} ${x.path}`), ['added $[0]']);
  assert.deepEqual(diff([1, 2, 3, 4], [1, 2, 9, 3, 4]).map((x) => `${x.kind} ${x.path}`), ['added $[2]']);
  assert.deepEqual(diff([{ id: 1 }, { id: 2 }, { id: 3 }], [{ id: 3 }, { id: 1 }, { id: 2 }]).map((x) => `${x.kind} ${x.path}`), ['added $[0]', 'removed $[2]']);
  // (fewer changes said by position: kept)
  assert.deepEqual(diff([1, 2, 3], [3, 2, 1]).map((x) => `${x.kind} ${x.path}`), ['changed $[0]', 'changed $[2]']);
  // (a changed item between matched ones walked into)
  assert.deepEqual(diff([{ a: 1 }, { b: 1 }, { c: 1 }], [{ a: 1 }, { b: 2 }, { c: 1 }]).map((x) => x.path), ['$[1].b']);
  // (equal by value, keys in another order: no change)
  assert.deepEqual(diff([{ a: 1, b: 2 }, 5], [9, { b: 2, a: 1 }, 5]).map((x) => `${x.kind} ${x.path}`), ['added $[0]']);
});

test('diff nested and type change', () => {
  const d = diff({ a: { x: 1 } }, { a: { x: 2 } });
  assert.equal(d[0].path, '$.a.x');
  assert.equal(d[0].kind, 'changed');
  const t = diff({ a: 1 }, { a: '1' });
  assert.equal(t[0].kind, 'changed');
});

test('diff paths quote odd keys and carry parts', () => {
  const d = diff({ 'a.b': 1, 'my key': [1] }, { 'a.b': 2, 'my key': [1, 2] });
  assert.deepEqual(d.map((x) => x.path), ['$["a.b"]', '$["my key"][1]']);
  assert.deepEqual(d[1].parts, [{ key: 'my key' }, { index: 1 }]);
  assert.equal(diff(1, 2)[0].path, '$');
});

test('diff: a key named like an Object.prototype member is no special case', () => {
  const d = diff({}, { constructor: 1, toString: 'x' });
  assert.deepEqual(d.map((x) => `${x.kind} ${x.path}`), ['added $.constructor', 'added $.toString']);
  assert.deepEqual(diff({ constructor: 1 }, {}).map((x) => x.kind), ['removed']);
});

test('diffPreview: containers by size and first members, scalars as JSON, capped', () => {
  assert.equal(diffPreview({ a: 1, b: 2 }), '{2} a: 1, b: 2');
  assert.equal(diffPreview([1, 2, 3]), '[3] 1, 2, 3');
  assert.equal(diffPreview({ id: 2, kids: [1] }), '{2} id: 2, kids: [1]');
  assert.equal(diffPreview({}), '{0}');
  assert.equal(diffPreview('x'), '"x"');
  assert.equal(diffPreview(null), 'null');
  assert.equal(diffPreview('y'.repeat(100)), '"' + 'y'.repeat(58) + '…');
});

test('diff respects the cap', () => {
  const a = Array.from({ length: 100 }, (_, i) => i);
  const b = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.ok(diff(a, b, 10).length <= 10);
});

test('collectTexts: the values of a jq result, each as written; resultDocument: one, or an array', () => {
  assert.deepEqual(collectTexts('{"a":1}'), ['{"a":1}']);
  assert.deepEqual(collectTexts('1\n2\n3'), ['1', '2', '3']);
  assert.deepEqual(collectTexts('"alpha"'), ['"alpha"']);
  assert.deepEqual(collectTexts('{\n  "a": 1\n}\n{\n  "a": 2\n}'), ['{\n  "a": 1\n}', '{\n  "a": 2\n}']);
  assert.deepEqual(collectTexts(''), []);
  assert.deepEqual(collectTexts('   '), []);
  assert.deepEqual(collectTexts('12345678901234567890\n1.10'), ['12345678901234567890', '1.10']);
  assert.equal(collectTexts(Array.from({ length: 100005 }, (_, i) => String(i)).join('\n')).length, 100005);
  assert.equal(resultDocument(['{"a": 1.10}']), '{"a": 1.10}\n');
  const many = resultDocument(['{\n  "a": 12345678901234567890\n}', '"x\\ny"']);
  assert.equal(many, '[\n  {\n    "a": 12345678901234567890\n  },\n  "x\\ny"\n]\n');
  assert.equal(parse(many).ok, true);
});

test('a "__proto__" member is data: toPlain and plainC keep it, JSONPath finds it', async () => {
  const { parse } = await import('../js/json-parse.js');
  const { parseCompact } = await import('../js/json-compact.js');
  const { toPlain } = await import('../js/tree-query.js');
  const { plainC } = await import('../js/compact-query.js');
  const text = '{"__proto__": {"x": 1}, "a": 2}';
  for (const plain of [toPlain(parse(text).root), plainC(parseCompact(text), 0)]) {
    assert.deepEqual(Object.keys(plain), ['__proto__', 'a']);
    assert.equal(Object.getPrototypeOf(plain), Object.prototype);
    assert.deepEqual(jsonPath(plain, '$.__proto__.x').map((m) => m.value), [1]);
  }
});

test('jsonPath: result paths quote keys as paths do; own keys only; any key after a dot', async () => {
  const { parsePath } = await import('../js/path.js');
  const doc = { 'a.b': 1, '0': 'zero', 'x y': 3, 名前: 'taro', $schema: 's' };
  for (const m of jsonPath(doc, '$.*')) assert.deepEqual(parsePath(m.path), [{ key: Object.keys(doc).find((k) => doc[k] === m.value) }], m.path);
  assert.deepEqual(jsonPath(doc, '$.名前').map((m) => m.value), ['taro']);
  assert.deepEqual(jsonPath({ a: 1 }, '$.constructor'), []);
  assert.deepEqual(jsonPath([{ a: 1 }, {}], '$[?(@.constructor)]'), []);
  assert.deepEqual(jsonPath({ b: { toString: 2 } }, '$..toString').map((m) => m.value), [2]);
});

test('diff and JSONPath keep integers past 2^53 exact', async () => {
  const { parseCompact } = await import('../js/json-compact.js');
  const { plainC } = await import('../js/compact-query.js');
  const a = plainC(parseCompact('{"id": 9007199254740993, "n": 1.5}'), 0, true), b = plainC(parseCompact('{"id": 9007199254740992, "n": 1.5}'), 0, true);
  assert.deepEqual(diff(a, b).map((c) => [c.path, diffPreview(c.old), diffPreview(c.new)]), [['$.id', '9007199254740993', '9007199254740992']]);
  assert.equal(jsonPath([a, b], '$[?(@.id == 9007199254740993)]').length, 1);
  assert.equal(typeof plainC(parseCompact('[9007199254740993]'), 0)[0], 'number'); // (Ajv's: Numbers)
});

test('exact numbers: one value is one type, whatever its spelling', async () => {
  const { numberOf } = await import('../js/tree-query.js');
  const same = [['1e16', '10000000000000000'], ['1e23', '100000000000000000000000'], ['9007199254740993', '9.007199254740993e15'], ['9007199254740993', '9007199254740993.0'], ['-9007199254740993', '-90071992547409930e-1']];
  for (const [a, b] of same) assert.ok(numberOf(a, true) === numberOf(b, true), `${a} === ${b}`);
  assert.equal(typeof numberOf('9007199254740993', true), 'bigint');
  assert.equal(numberOf('6.02e23', true), 6.02e23);
  assert.equal(numberOf('1.5e300', true), 1.5e300);
  assert.notEqual(numberOf('99999999999999999999999', true), numberOf('1e23', true));
  assert.notEqual(numberOf('9007199254740993', true), numberOf('9007199254740992', true));
  const doc = [{ n: numberOf('10000000000000000', true) }, { n: numberOf('1e16', true) }];
  assert.deepEqual(jsonPath(doc, '$[?(@.n==1e16)]').map((m) => m.path), ['$[0]', '$[1]']);
  assert.deepEqual(diff({ n: numberOf('1e16', true) }, { n: numberOf('10000000000000000', true) }), []);
});

test('problems capped: errors before warnings, in text order', async () => {
  const { firstProblems } = await import('../js/limits.js');
  const list = [...Array.from({ length: 5 }, (_, i) => ({ severity: 'warning', offset: i })), { severity: 'error', offset: 9 }, { severity: 'warning', offset: 10 }];
  assert.deepEqual(firstProblems(list, 3).map((e) => e.offset), [0, 1, 9]);
  assert.deepEqual(firstProblems(list, 10), list);
  const errs = Array.from({ length: 4 }, (_, i) => ({ severity: 'error', offset: i }));
  assert.deepEqual(firstProblems([{ severity: 'warning', offset: -1 }, ...errs], 2).map((e) => e.offset), [0, 1]);
});

test('a repeated key: JSONPath and diff name its last member, as the value they read', async () => {
  const { parseCompact } = await import('../js/json-compact.js');
  const { lastPartsC } = await import('../js/compact-query.js');
  const { lastParts } = await import('../js/tree-query.js');
  const { parse } = await import('../js/json-parse.js');
  const { keyPart, placeIn } = await import('../js/path.js');
  const big = '{' + Array.from({ length: 50 }, (_, i) => `"a": ${i}`).join(', ') + ', "o": {"x": 1, "x": {"y": 2}}}';
  for (const t of ['{"a": 111, "a": 222, "b": 3}', big]) {
    const c = parseCompact(t), r = parse(t).root;
    for (const p of [[{ key: 'a' }], [{ key: 'b' }], [{ key: 'zz' }], [{ key: 'o' }, { key: 'x' }, { key: 'y' }], [{ key: 'a', nth: 1 }]]) assert.deepEqual(lastPartsC(c, p), lastParts(r, p), JSON.stringify(p));
  }
  assert.deepEqual(lastPartsC(parseCompact(big), [{ key: 'a' }]), [{ key: 'a', nth: 49 }]);
  assert.deepEqual(lastPartsC(parseCompact(big), [{ key: 'o' }, { key: 'x' }, { key: 'y' }]), [{ key: 'o' }, { key: 'x', nth: 1 }, { key: 'y' }]);
  const kids = parse(big).root.children;
  assert.deepEqual(keyPart(kids, 37), { key: 'a', nth: 37 });
  assert.equal(placeIn([2, 5, 9], 9), 2); assert.equal(placeIn([2, 5, 9], 4), -1);
});

test('diff past its cap says so', () => {
  // (every item different: aligned, [0..5999] against [1..6000] is 2 changes)
  const a = Array.from({ length: 6000 }, (_, i) => i), b = a.map((x) => -x - 1);
  const d = diff(a, b);
  assert.equal(d.length, 5000); assert.equal(d.truncated, true);
  assert.equal(diff(a, a.map((x) => x + 1)).length, 2);
  assert.equal(diff([1], [2]).truncated, undefined);
});

test('previews and hints cut whole chars: never half a surrogate pair', async () => {
  const { cutText } = await import('../js/limits.js');
  const { pickHint } = await import('../js/hint.js');
  assert.equal(cutText('ab😀c', 3), 'ab'); assert.equal(cutText('ab😀c', 4), 'ab😀'); assert.equal(cutText('ab', 5), 'ab');
  for (let n = 50; n < 70; n++) assert.ok(diffPreview('x'.repeat(n) + '😀'.repeat(20)).isWellFormed());
});

test('search returns the best matches of the whole tree, not the first found', async () => {
  const { parseCompact } = await import('../js/json-compact.js');
  const { searchC } = await import('../js/compact-query.js');
  const { searchTree, fuzzyScore } = await import('../js/fuzzy.js');
  const { parse } = await import('../js/json-parse.js');
  const t = JSON.stringify({ ...Object.fromEntries(Array.from({ length: 3000 }, (_, i) => ['inside_' + i, i])), id: 1 });
  for (const m of [searchC(parseCompact(t), 'id', { cap: 10 }), searchTree(parse(t).root, 'id', { cap: 10 })]) {
    assert.equal(m[0].preview, 'id'); assert.equal(m.length, 10);
  }
  // (a: 1 + 6 at a start; b: 1 + 6 after a separator; less 3 / 8 rounded down)
  assert.equal(fuzzyScore('ab', 'a_b'), 14); assert.equal(fuzzyScore('ab', 'xaxb'), 2); assert.equal(fuzzyScore('ab', 'b'), null);
});

test('jqMessage: the stderr of jq as one line', () => {
  assert.equal(jqMessage('Non-zero exit code: 3\njq: error: syntax error, unexpected end of file (Unix shell quoting issues?) at <top-level>, line 1:\n.[ \njq: 1 compile error'), 'syntax error, unexpected end of file at line 1 — in: .[');
  assert.equal(jqMessage('Non-zero exit code: 5\njq: parse error: Unfinished JSON term at EOF at line 1, column 5'), 'Unfinished JSON term at EOF at line 1, column 5');
  assert.equal(jqMessage('Non-zero exit code: 5\njq: error (at <stdin>:0): Cannot index number with "a"'), 'Cannot index number with "a"');
  assert.equal(jqMessage('jq did not load'), 'jq did not load');
  assert.equal(jqMessage('Non-zero exit code: 5\njq: error (at inputString:0) (not a string): null'), 'error with a value that is not a string: null');
});

test('collectTexts stops at a value that is not JSON', () => {
  assert.deepEqual(collectTexts('1\n2 x'), ['1', '2']);
  assert.deepEqual(collectTexts('[1]\n{"a": tru}'), ['[1]']);
});

test('JSONPath (RFC 9535): unions, descendants, slices with negative steps', () => {
  const v = (d, q) => jsonPath(d, q).map((m) => m.value);
  const arr = [0, 1, 2, 3, 4];
  assert.deepEqual(v(arr, '$[::-1]'), [4, 3, 2, 1, 0]);
  assert.deepEqual(v(arr, '$[3:0:-1]'), [3, 2, 1]);
  assert.deepEqual(v(arr, '$[::0]'), []);
  assert.deepEqual(v(arr, '$[-2:]'), [3, 4]);
  assert.deepEqual(v(arr, '$[0,2,-1]'), [0, 2, 4]);
  assert.deepEqual(v({ a: 1, b: 2 }, "$['a','b']"), [1, 2]);
  const d = { a: { b: 1 }, c: [{ d: 2 }] };
  assert.deepEqual(jsonPath(d, '$..*').map((m) => m.path), ['$.a', '$.c', '$.a.b', '$.c[0]', '$.c[0].d']);
  assert.deepEqual(v(d, '$..[0]'), [{ d: 2 }]);
  assert.deepEqual(v(d, "$..['b']"), [1]);
  assert.deepEqual(jsonPath(d, '$.c[0].d')[0].parts, [{ key: 'c' }, { index: 0 }, { key: 'd' }]);
});

test('JSONPath (RFC 9535): filters -- typed comparisons, logic, functions, strings', () => {
  const v = (d, q) => jsonPath(d, q).map((m) => m.value);
  assert.deepEqual(v([{ v: '5' }, { v: 5 }], '$[?@.v < 9]'), [{ v: 5 }]); // (a string is not below a number)
  assert.deepEqual(v([{ v: null }, { v: true }], '$[?@.v <= 0 || @.v > 0]'), []);
  assert.deepEqual(v([{ a: { b: 1 } }, { a: { b: 2 } }], '$[?(@.a.b == 1)]'), [{ a: { b: 1 } }]);
  assert.deepEqual(v([{ n: 'a)b' }], "$[?(@.n == 'a)b')]"), [{ n: 'a)b' }]);
  assert.deepEqual(v([{ a: 1, b: 2 }, { a: 1 }], '$[?@.a == 1 && !@.b]'), [{ a: 1 }]);
  assert.deepEqual(v([{ v: 0 }, { v: false }, {}], '$[?@.v]').length, 2); // (existence, not truth)
  assert.deepEqual(v([{}, { v: 1 }], '$[?@.v != 1]'), [{}]);
  assert.deepEqual(v([{ s: 'abc' }, { s: 'xyz' }], "$[?match(@.s, 'a.c')]"), [{ s: 'abc' }]);
  assert.deepEqual(v([{ s: 'abc' }, { s: 'xyz' }], "$[?search(@.s, 'y')]"), [{ s: 'xyz' }]);
  assert.deepEqual(v([[1, 2], [1]], '$[?length(@) == 2]'), [[1, 2]]);
  assert.deepEqual(v([{ a: [1, 2, 3] }, { a: [] }], '$[?count(@.a[*]) > 1]'), [{ a: [1, 2, 3] }]);
  assert.deepEqual(v({ 'a\nb': 1, é: 2 }, '$["a\\nb"]'), [1]);
  assert.deepEqual(v({ é: 2 }, '$["\\u00e9"]'), [2]);
  assert.deepEqual(v([{ a: "it's" }], "$[?@.a == 'it\\'s']"), [{ a: "it's" }]);
  assert.deepEqual(v([{ v: 12345678901234567890n }], '$[?@.v == 12345678901234567890]').length, 1);
});

test('JSONPath: a bad query says where; a huge one stops', () => {
  // (positions in the query as typed, not past an implied "$." or trimmed spaces)
  for (const [q, at] of [['a.b[?@.x = 1]', 10], ['   $.a.b[?@.x = 1]', 15], ['a[', 3], ['$.a junk', 5]]) assert.throws(() => jsonPath({}, q), new RegExp(`at character ${at}$`), q);
  for (const q of ['$[?(@.a = 1)]', '$[0.5:2]', '$[::0.5]', '$[?(@.a =~ /x/)]', '$.a junk', '$[?@.* == 1]', '$[?nope(@)]']) assert.throws(() => jsonPath([{ a: 1 }], q), /JSONPath: .* at character \d+/, q);
  let deep = { a: 1 };
  for (let i = 0; i < 1000; i++) deep = { a: deep };
  const m = jsonPath(deep, '$..a..a..a', { cap: 1000 });
  assert.equal(m.length, 1000); assert.equal(m.more, true);
  assert.throws(() => jsonPath(deep, '$..a..a..zz', { cap: 1000 }), /too much work/);
});

test('previewJSON: one line, cut, a big integer as its digits', async () => {
  const { previewJSON } = await import('../js/jsonpath.js');
  assert.equal(previewJSON({ a: [1, 12345678901234567890n, 'x'] }), '{"a":[1,12345678901234567890,"x"]}');
  const long = previewJSON(Array.from({ length: 1e5 }, (_, i) => i), 50);
  assert.equal(long.length, 50); assert.ok(long.endsWith('…'));
});

test('JSONPath: match/search are I-Regexp and share no cache; comparisons count toward the limit', () => {
  const v = (d, q) => jsonPath(d, q).map((m) => m.value);
  assert.deepEqual(v(['qq'], "$[?search(@, '^q')]"), []);
  assert.deepEqual(v(['qq'], "$[?match(@, 'q')]"), []);
  assert.deepEqual(v(['^ab', 'abc'], "$[?search(@, '^ab')]"), ['^ab']);
  assert.deepEqual(v(['-'], "$[?match(@, '\\\\-')]"), ['-']);
  assert.deepEqual(v(['1'], "$[?match(@, '\\\\d')]"), []);
  const t0 = performance.now();
  assert.deepEqual(v(['a'.repeat(30) + '!'], "$[?match(@, '(a+)+')]"), []);
  assert.ok(performance.now() - t0 < 1000);
  const rows = Array.from({ length: 1000 }, () => Array.from({ length: 1000 }, (_, i) => i));
  assert.throws(() => jsonPath(rows, '$[?count($[?@ == $[0]]) > 0]'), /too much work/);
});

test('JSONPath: surrogate escapes in pairs only; no space before the ( of a function; long number literals', () => {
  assert.deepEqual(jsonPath({ '😀': 1 }, "$['\\uD83D\\uDE00']").map((m) => m.value), [1]);
  for (const q of ["$['\\uD83D']", "$['\\uDE00']", "$['\\uD83Dx']", "$['\\uD83D\\u0041']", '$[?length (@) == 1]']) assert.throws(() => jsonPath({}, q), /JSONPath:/, q);
  const big = '1' + '0'.repeat(449);
  assert.equal(jsonPath([BigInt(big)], `$[?@ == ${big}]`).length, 1);
});

test('exact numbers past a double: Decimal, compared by value in diff and JSONPath', async () => {
  const { toPlain, numberOf, numCompare, Decimal } = await import('../js/tree-query.js');
  const P = (t) => toPlain(parse(t).root, true);
  assert.ok(numberOf('0.10000000000000000001', true) instanceof Decimal);
  assert.equal(typeof numberOf('0.30000000000000004', true), 'number');
  assert.equal(typeof numberOf('1.10', true), 'number');
  assert.equal(numCompare(numberOf('11091.0000000000000000000001', true), 11091), 1); // (a double rounds it to an integer: it is not one)
  assert.equal(numCompare(numberOf('1e1000', true), numberOf('1E1000', true)), 0);
  for (const [a, b] of [['[1e1000]', '[2e1000]'], ['[0.1]', '[0.10000000000000000001]'], ['[1e-400]', '[0]']]) assert.equal(diff(P(a), P(b)).length, 1, a + ' ' + b);
  assert.deepEqual(diff(P('{"a": 1}'), P('{"toString": 1, "a": 1}')).map((c) => c.kind + ' ' + c.path), ['added $.toString']);
  const d = P('[1e1000, 2e1000, 0.1, 1e-400]');
  assert.deepEqual(jsonPath(d, '$[?@ > 1e999]').map((m) => m.path), ['$[0]', '$[1]']);
  assert.deepEqual(jsonPath(d, '$[?@ < 0.1]').map((m) => m.path), ['$[3]']);
  assert.deepEqual(jsonPath(d, '$[0].*'), []);
});

test('JSONPath: a pattern past the I-Regexp limits is an error; compiling counts toward the step limit', () => {
  assert.throws(() => jsonPath(['a'], "$[?match(@, '(){1000000000}x')]"), /JSONPath: the pattern needs more than/);
  const rows = Array.from({ length: 300 }, (_, i) => ({ s: 'a', r: `a{${99000 + i}}` }));
  assert.throws(() => jsonPath(rows, '$[?match(@.s, @.r)]'), /too much work/);
});

test('exact numbers: an exponent past 2^53 is exact', async () => {
  const { numberOf, numCompare } = await import('../js/tree-query.js');
  const n = (r) => numberOf(r, true);
  assert.equal(numCompare(n('1e9007199254740993'), n('1e9007199254740992')), 1);
  assert.equal(numCompare(n('10e9007199254740992'), n('1e9007199254740993')), 0);
  assert.equal(String(n('1e10000000000000000000000000')), '1e10000000000000000000000000');
  assert.equal(numCompare(n('-1e-9007199254740993'), n('0')), -1);
});

test('diff: one pass -- deep nesting over a large object costs its size, not depth x size', () => {
  let a = Object.fromEntries(Array.from({ length: 20000 }, (_, i) => ['k' + i, i])), b = { ...a, k19999: -1 };
  for (let d = 0; d < 300; d++) { a = { a }; b = { a: b }; }
  const t0 = performance.now(), r = diff(a, b);
  assert.ok(performance.now() - t0 < 1500);
  assert.equal(r.length, 1);
  assert.equal(r[0].parts.length, 301);
  assert.deepEqual(diff({ x: 1, y: 2 }, { y: 2, z: 3 }).map((c) => [c.kind, c.path]), [['removed', '$.x'], ['added', '$.z']]);
});

test('graphModel: a graph of maxNodes reads about that many nodes, on a tree and on a compact one', async () => {
  const { graphModel } = await import('../js/tree-query.js');
  const { parseCompact } = await import('../js/json-compact.js');
  const { graphModelC, view } = await import('../js/compact-query.js');
  const t = '{"a":[1,{"b":2,"b":3}],"c":{"d":[]},"e":"x"}';
  const want = JSON.stringify(graphModel(parse(t).root, [], 200));
  assert.equal(JSON.stringify(graphModelC(parseCompact(t), [], 200)), want);
  assert.equal(JSON.stringify(graphModel(view(parseCompact(t), 0), [], 200)), want);
  for (const max of [1, 3, 5]) assert.deepEqual(graphModelC(parseCompact(t), [], max).nodes.map((n) => n.path), graphModel(parse(t).root, [], max).nodes.map((n) => n.path));
  const big = parseCompact('[' + '0,'.repeat(1e6) + '0]');
  // (the best of three: one sample took a collection of the 1,000,000-item
  // parse beside it, in the full run's parallel files -- 50 ms missed twice)
  let g, best = Infinity;
  for (let i = 0; i < 3; i++) { const t0 = performance.now(); g = graphModelC(big, [], 200); best = Math.min(best, performance.now() - t0); }
  assert.ok(best < 50, `${best} ms`);
  assert.equal(g.nodes.length, 200); assert.equal(g.truncated, true);
});

test('busyAfter: two at once -- the line shows the latest, and the last one done puts back the line from before', async () => {
  const { busyAfter } = await import('../js/busy.js');
  const el = { textContent: 'stats', attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; } };
  const a = busyAfter(el, 'inferring the schema…', 0);
  await new Promise((r) => setTimeout(r, 5));
  const b = busyAfter(el, 'searching…', 0);
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(el.textContent, 'searching…');
  b(); assert.equal(el.textContent, 'inferring the schema…');
  a(); assert.equal(el.textContent, 'stats'); assert.equal(el.attrs['aria-busy'], undefined);
  const c = busyAfter(el, 'x', 0); await new Promise((r) => setTimeout(r, 5)); const d = busyAfter(el, 'y', 0); await new Promise((r) => setTimeout(r, 5));
  c(); assert.equal(el.textContent, 'y'); d(); assert.equal(el.textContent, 'stats');
});

test('table columns: every item\'s keys, not the first 200 items\'', async () => {
  const { tableWindow } = await import('../js/tree-query.js');
  const { parseCompact } = await import('../js/json-compact.js');
  const { tableWindowC } = await import('../js/compact-query.js');
  const t = JSON.stringify(Array.from({ length: 300 }, (_, i) => (i === 250 ? { a: i, late: 'L' } : { a: i })));
  assert.deepEqual(tableWindow(parse(t).root, [], 250, 1).columns, ['a', 'late']);
  const w = tableWindowC(parseCompact(t), [], 250, 1);
  assert.deepEqual(w.columns, ['a', 'late']); assert.deepEqual(w.rows[0], ['250', 'L']);
});

test('sw.js caches every module of the app (one left out: the page dead offline)', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const src = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const app = src.slice(src.indexOf('const APP = ['), src.indexOf('];', src.indexOf('const APP = [')));
  const listed = new Set([...app.matchAll(/'([^']+)'/g)].map((m) => m[1]));
  const missing = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js') && !listed.has('js/' + f));
  assert.deepEqual(missing, []);
});

test('hostile input: a wide table is capped, empty regex steps are counted, paths are unambiguous', async () => {
  const { parseCompact } = await import('../js/json-compact.js');
  const { tableWindowC } = await import('../js/compact-query.js');
  const { jsonPath: run } = await import('../js/jsonpath.js');
  const { jsonPath, parsePath } = await import('../js/path.js');
  const row = '{' + Array.from({ length: 30000 }, (_, i) => `"k${i}":${i}`).join(',') + '}';
  const t0 = performance.now();
  const w = tableWindowC(parseCompact('[' + row + ']'), [], 0, 30);
  assert.ok(performance.now() - t0 < 2000);
  assert.equal(w.columns.length, 1000); assert.equal(w.columnsTotal, 30000); assert.equal(w.rows[0][999], '999');
  const doc = { items: [{ s: 'b'.repeat(10000), re: '()*'.repeat(33000) + 'a' }] };
  const t1 = performance.now();
  assert.throws(() => run(doc, '$.items[?search(@.s, @.re)]'), /stopped after/);
  assert.ok(performance.now() - t1 < 5000);
  assert.equal(jsonPath([{ key: '$schema' }]), '$["$schema"]');
  assert.equal(jsonPath([{ key: 'a\u202eb' }]), '$["a\\u202eb"]');
  assert.deepEqual(parsePath(jsonPath([{ key: 'a\u202eb' }])), [{ key: 'a\u202eb' }]);
});

// (one place said once, not after each of jq's two messages)
test('jqMessage: "at line 1" once for two errors at one place', () => {
  const s = jqMessage('Non-zero exit code: 3\njq: error: syntax error, unexpected INVALID_CHARACTER (Unix shell quoting issues?) at <top-level>, line 1:\n.k\njq: error: try .["field"] instead of .field for unusually named fields at <top-level>, line 1:\n.k\njq: 2 compile errors');
  assert.equal((s.match(/at line 1/g) || []).length, 1, s);
});

test('diff: a large array many arrays deep is compared once, not once a level', () => {
  const mk = (last) => { let v = Array.from({ length: 200000 }, (_, i) => (i === 199999 ? last : i)); for (let d = 0; d < 300; d++) v = d % 2 ? [v] : [0, v]; return v; };
  const a = mk(1), b = mk(2), t = performance.now(), r = diff(a, b);
  assert.equal(r.length, 1); assert.equal(r[0].old, 1); assert.equal(r[0].new, 2);
  assert.ok(performance.now() - t < 1500, `${Math.round(performance.now() - t)} ms`);
});

test('jqMessage: a run\'s error has all its lines, and none of debug\'s or stderr\'s', () => {
  const run = (s, n = 5) => jqMessage(`Non-zero exit code: ${n}\n${s}`), at = 'jq: error (at inputString:0): ';
  assert.equal(run(`["DEBUG:","a"]\n${at}Invalid numeric literal (while parsing 'a')`), "Invalid numeric literal (while parsing 'a')");
  assert.equal(run(`${at}l1\nl2\nl3`), 'l1 l2 l3');
  assert.equal(run(`x\n${at}e`), 'e');
  assert.equal(run('jq: error (at inputString:0):'), 'error with an empty message');
  assert.equal(run(`${at}jq: 3 compile errors`), 'jq: 3 compile errors');
  assert.equal(run('["DEBUG:","a"]\nbye\nyou', 3), 'bye you');
  assert.equal(run(''), 'halt_error stopped the filter with exit code 5');
});

test('jqHint: what to type instead, and nothing where it cannot tell', () => {
  const undef = (n, k = 0) => `${n}/${k} is not defined at line 1 — in: ${n}`, syn = 'syntax error, unexpected INVALID_CHARACTER at line 1';
  assert.match(jqHint('users', undef('users'), '{"users": []}'), /a key begins with a dot: \.users$/);
  assert.match(jqHint('.users | len', undef('len')), /length$/);
  assert.match(jqHint(".users[] | select(.name == 'Ann')", syn), /double quotes/);
  assert.match(jqHint('.users | map(.name', syn), /not closed: \($/);
  assert.match(jqHint('.first-name', undef('name')), /\."first-name"$/);
  assert.match(jqHint('.users.name', 'Cannot index array with string "name"', '{"users": []}'), /put \[\] after its name/);
  assert.equal(jqHint('$.users[0]', syn), ''); assert.equal(jqHint('.a', 'Cannot index number with "a"'), ''); assert.equal(jqHint('constructor', undef('constructor')).includes('native'), false);
});
test('JSONPath: what was expected is said as expected, and a jq filter as one', () => {
  const e = (q) => { try { jsonPath({ users: [{ name: 'Ann' }] }, q); return ''; } catch (x) { return x.message; } };
  assert.match(e('$.'), /expected a name/); assert.match(e('$.users[].name'), /\[\*\] here, not \[\]: \$\.users\[\*\]\.name$/); assert.match(e('.users | map(.name)'), /jq box/);
});

test('jqHint and JSONPath: advice that works when typed as told', () => {
  assert.match(jqHint('.users | map', 'map/0 is not defined at line 1 — in: .users | map'), /needs something in its brackets: map\(…\)$/);
  assert.match(jqHint('.count-1 | len', 'len/0 is not defined at line 1'), /length$/);
  const e = (q) => { try { jsonPath([{ name: 'Ann' }], q); return ''; } catch (x) { return x.message; } };
  const told = / (\S+)$/.exec(e('.[].name'))[1]; assert.equal(e(told), '', told); assert.match(e('$.users[] | .name'), /without the \$$/);
});
