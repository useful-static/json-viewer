import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parseCompact, parseLoose, lineCol, BAIL } from '../js/json-compact.js';
import { graphModelC } from '../js/compact-query.js';
import { view, plainOf, descC, childrenWindowC, locateC, atOffsetC, tableWindowC, formatC, formatCompact, searchC, csvC, resolveC, jsonToYamlC, plainC } from '../js/compact-query.js';
import { toPlain, graphModel } from '../js/tree-query.js';
import { resolvePath } from '../js/path.js';
import { searchTree } from '../js/fuzzy.js';
import { jsonToYaml } from '../js/yaml.js';
import { inferSchema, inferDocumentSchema } from '../js/schema.js';
import { relatedValues } from '../js/census.js';
import { toCSV } from '../js/csv.js';
import { format } from '../js/format.js';
import { descOf, childrenWindow, locate, atOffset, tableWindow } from '../js/tree-query.js';
import { generatedDoc, fixtures, scalars } from './sample-docs.mjs';

// The oracle for the compact tree is the object parser: the view must
// materialise to parse()'s tree exactly, stats and warnings must match, and
// every native query must answer what its object-tree version answers.
function warningsOf(c) {
  return c.dups.map(([ks, key]) => ({ message: `duplicate key "${key}"`, ...lineCol(c, ks), offset: ks, severity: 'warning' }));
}
function every(root, fn, parts = []) {
  fn(root, parts);
  if (root.type === 'object') root.children.forEach((m) => every(m.node, fn, [...parts, { key: m.key }]));
  else if (root.type === 'array') root.children.forEach((n, i) => every(n, fn, [...parts, { index: i }]));
}
// loose: a text with syntax errors, held by parseLoose (its errors and ok
// are parse()'s; it is never formatted -- the page refuses while errors stand)
function check(src, label, { loose = false } = {}) {
  const p = parse(src);
  const c = loose ? parseLoose(src) : parseCompact(src);
  assert.deepEqual(plainOf(view(c, 0)), p.root, `${label}: view = parse() tree`);
  // the whole-tree features answer the same on a view as on parse()'s tree
  // (what the worker posts of a match: everything but the node object)
  const sent = (ms) => ms.map(({ path, kind, score, preview }) => ({ path, kind, score, preview }));
  for (const q of ['a', 'k', 'x', 'doc', '1']) assert.deepEqual(sent(searchTree(view(c, 0), q, { cap: 50 })), sent(searchTree(p.root, q, { cap: 50 })), `${label}: search ${q}`);
  // searchC (the worker's search of a compact tree) answers what searchTree answers -- case, escapes,
  // non-ASCII, a quote; cap 2 stops early (past 8 matches) on the same walk
  for (const q of ['a', 'k', 'x', 'doc', '1', 'A', 'Doc', 'é', 'ü', '\\', '"', 'n', '\u00e9t', ''])
    for (const cap of [50, 2]) assert.deepEqual(sent(searchC(c, q, { cap })), sent(searchTree(p.root, q, { cap })), `${label}: searchC ${JSON.stringify(q)} cap ${cap}`);
  assert.deepEqual(inferDocumentSchema(view(c, 0)), inferDocumentSchema(p.root), `${label}: document schema`);
  // YAML export: the same text, or the same refusal (a broken document)
  const yamlOf = (f) => { try { return f(); } catch (err) { return 'THROWS ' + err.message; } };
  assert.equal(yamlOf(() => jsonToYamlC(c)), yamlOf(() => jsonToYaml(p.root)), `${label}: yaml`);
  assert.deepEqual(toPlain(view(c, 0)), toPlain(p.root), `${label}: toPlain`);
  assert.deepEqual(plainC(c, 0), toPlain(p.root), `${label}: plainC`);
  assert.deepEqual(graphModel(view(c, 0), [], 200), graphModel(p.root, [], 200), `${label}: graph`);
  every(p.root, (_, parts) => {
    const v = resolvePath(view(c, 0), parts);
    const node = resolvePath(p.root, parts); // (a repeated key resolves to its first member, on both sides)
    const at = `${label} ${JSON.stringify(parts)}`;
    assert.deepEqual(inferSchema(v), inferSchema(node), `${at}: schema`);
    assert.deepEqual(relatedValues(view(c, 0), parts), relatedValues(p.root, parts), `${at}: census`);
    assert.equal(toCSV(v), toCSV(node), `${at}: csv`);
    assert.equal(csvC(c, resolveC(c, parts)), toCSV(node), `${at}: csvC`);
  });
  assert.deepEqual({ nodes: c.nodes, bytes: src.length, depth: c.depth }, p.stats, `${label}: stats`);
  if (loose) { assert.deepEqual(c.errors, p.errors, `${label}: errors`); assert.equal(c.ok, p.ok, `${label}: ok`); }
  else assert.deepEqual(warningsOf(c), p.errors, `${label}: warnings`);
  assert.deepEqual(descC(c, 0), descOf(p.root), `${label}: root desc`);
  every(p.root, (node, parts) => {
    const at = `${label} ${JSON.stringify(parts)}`;
    assert.deepEqual(locateC(c, parts), locate(p.root, parts), `${at}: locate`);
    assert.deepEqual(childrenWindowC(c, parts, 0, 50), childrenWindow(p.root, parts, 0, 50), `${at}: children`);
    assert.deepEqual(childrenWindowC(c, parts, 1, 2), childrenWindow(p.root, parts, 1, 2), `${at}: children window`);
    assert.deepEqual(tableWindowC(c, parts, 0, 20), tableWindow(p.root, parts, 0, 20), `${at}: table`);
  });
  for (let off = -1; off <= src.length; off++) assert.deepEqual(atOffsetC(c, off), atOffset(p.root, off), `${label} @${off}: atOffset`);
  for (const opts of loose ? [] : [{ indent: 2 }, { indent: 4 }, { minify: true }]) {
    assert.equal(formatC(c, opts), format(p.root, opts), `${label} ${JSON.stringify(opts)}: formatC`);
    // the tree built while writing = parsing the written text back
    const fc = formatCompact(c, opts);
    assert.deepEqual(fc.compact, parseCompact(fc.text), `${label} ${JSON.stringify(opts)}: formatCompact tree`);
  }
}

test('compact tree = parse() on the fixtures', () => { for (const [f, src] of fixtures()) check(src, f); });
test('compact tree = parse() on a generated document', () => check(generatedDoc(), 'generated'));
// Repeated keys (the warnings and their order): parseCompact compares a
// small object's keys in place and takes a Set past 16 keys or at an escape
test('compact tree = parse() on repeated keys, small and large objects', () => {
  const keys = (n, f) => Array.from({ length: n }, (_, i) => `"${f(i)}": ${i}`).join(', ');
  const docs = [
    '{"a": 1, "a": 2, "b": 3, "a": 4}',
    '{"ab": 1, "ba": 2, "ab": 3, "abc": 4, "ab ": 5, "a": 6}', // same length, other chars; prefixes
    '{"a": 1, "\\u0061": 2}', '{"\\u0061": 1, "a": 2, "a": 3}', '{"é": 1, "\\u00e9": 2, "é": 3}',
    '{"k": {"k": 1, "k": 2}, "k": {"k": 3}, "j": [{"k": 1}, {"k": 1, "k": 2}]}', // nested: no repeat across levels
    `{${keys(16, (i) => `k${i}`)}, "k3": 99}`, // the 17th key repeats one compared in place
    `{${keys(15, (i) => `k${i}`)}, "k3": 99, "k3": 100}`, // repeats at the switch
    `{${keys(40, (i) => `k${i % 13}`)}}`, // many repeats past the switch
    `{${keys(20, (i) => `k${i}`)}, "x": {${keys(20, (i) => `k${i % 3}`)}}, "k0": 1}`,
    `[${Array.from({ length: 30 }, (_, i) => `{${keys(1 + (i % 18), (j) => `f${j % (2 + (i % 5))}`)}}`).join(', ')}]`,
    // 20 open objects of 15 keys each: the compared spans outgrow their first stack
    Array.from({ length: 20 }, () => `{${keys(15, (i) => `k${i}`)}, "n": `).join('') + '{"k0": 1, "k0": 2}' + '}'.repeat(20),
  ];
  for (const d of docs) check(d, d.slice(0, 40));
});

test('compact tree = parse() on scalars and empties', () => { for (const s of scalars) check(s, JSON.stringify(s)); });
// (rows of no elements: the table's "value" column, so the CSV's -- [[],[]] came out as null rows)
test('CSV of arrays with no elements: a value column of [], as the table', () => {
  for (const s of ['[[],[]]', '[[], 1]', '[[1,2],[],null,[3]]']) check(s, s);
  assert.equal(toCSV(parse('[[],[]]').root), 'value\n[]\n[]\n');
  assert.equal(toCSV(parse('[[1,2],[],null,[3]]').root).split('\n')[0], 'column 1,column 2');
});

// the four white-space chars, mixed, between every token (and line starts after \n and \r\n)
test('compact tree = parse() with tabs, CR and LF between tokens', () => {
  for (const d of ['{\t"a"\t:\t[\t1\t,\t2\t]\t}', '\r\n\t{ \r\n\t\t"a" :\r\n 1,\n\t"b":\t\t{\t}\r\n}\t\n', '[\n\n  \t\n]', '\t\r\n 1 \t\r\n']) check(d, JSON.stringify(d));
});

test('parseCompact bails on what is not strict JSON (the full parser reports it)', () => {
  const bad = ['', ' ', '[1,]', '{"a":1,}', '{a:1}', "['x']", '[01]', '[1.]', '[.5]', '[1e]', '[-]', 'NaN', '[Infinity]', '"\\x"', '"\\u12G4"',
    '"a\nb"', '"\u0001"', '"open', '[1', '{"a"', '{"a":}', '[1] [2]', 'tru', 'nul', '[true false]', '[' .repeat(1002) + ']'.repeat(1002),
    '[1,\u000c2]', '[\u00011]', '{"a":\u000b1}', '[1\u0000]'];  // control chars that are not JSON white space
  for (const s of bad) {
    assert.throws(() => parseCompact(s), (e) => e === BAIL, JSON.stringify(s.slice(0, 30)));
    assert.ok(!parse(s).ok, `parse() also rejects ${JSON.stringify(s.slice(0, 30))}`);
  }
});

// The loose tree is parse()'s recovery: on text with every kind of syntax
// error, its view, errors, stats and every query must equal parse()'s.
const BROKEN = ['[1,]', '{"a":1,}', '{a:1}', '{a b: 1, : 2, "c" 3}', "['x', 'y\n']", '[01, -, 1., 1e, .5, -x]', 'NaN', '[Infinity, NaN]',
  '"\\x"', '"\\u12G4"', '"a\nb"', '"\u0001"', '"open', '[1', '{"a"', '{"a":}', '[1] [2]', 'tru', '[nul]', '[true false]', '{"k": [1 2], "k": {"x" 1}}',
  '{"a": "\\uD83D", "b": "x\\', '[{"a": 1}, {"a": 2 "b": 3}, {"a": }]', '{"": 1, "": 2, " ": 3}', '[\r\n1,\r\n,2\r\n]', '@', '[1, @, 2]'];
test('parseLoose = parse() on broken documents', () => {
  for (const s of BROKEN) check(s, JSON.stringify(s.slice(0, 40)), { loose: true });
  // past the nesting limit (too deep for deepEqual's recursion: compared as JSON)
  const deep = '['.repeat(1002) + ']'.repeat(1002);
  const p = parse(deep), c = parseLoose(deep);
  assert.equal(JSON.stringify(plainOf(view(c, 0))), JSON.stringify(p.root));
  assert.deepEqual([c.errors, c.ok, c.nodes, c.depth], [p.errors, p.ok, p.stats.nodes, p.stats.depth]);
});
test('parseLoose = parse() on fuzzed documents', () => {
  let seed = 3;
  const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >>> 8) % k; };
  const SNIPS = ['', ' ', '\n', '\r\n', '"', '\\', '\\u12', '\\x', 'x', '{', '}', '[', ']', ',', ':', '0', '01', '-', '1.', '1e', 'tru', 'NaN', "'s'", '\u0001', '😀', '\ud800', '"a":', 'a:1', '"k"'];
  const docs = [...fixtures().map(([, t]) => t), generatedDoc().slice(0, 1500) + ']}', ...scalars];
  let n = 0;
  for (const d of docs) {
    for (let i = 0; i < 25; i++) {
      let t = d;
      for (let k = 1 + rnd(3); k > 0; k--) { const p = rnd(t.length + 1); t = t.slice(0, p) + SNIPS[rnd(SNIPS.length)] + t.slice(Math.min(t.length, p + rnd(4))); }
      if (!t.trim()) continue; // an empty document has no tree (parseLoose: null, as parse()'s root)
      check(t, `fuzz ${JSON.stringify(t.slice(0, 60))}`, { loose: true });
      n++;
    }
  }
  assert.ok(n > 250, `checked ${n}`);
});
test('parseLoose: an empty document has no tree', () => { for (const s of ['', ' \n ']) assert.equal(parseLoose(s), null); });

test('a repeated key: each member is its own path, in both trees', () => {
  const t = '{"a": {"first": 1}, "b": 0, "a": {"second": 2}}';
  const c = parseCompact(t), r = parse(t).root;
  const items = childrenWindowC(c, [], 0, 10).items;
  assert.deepEqual(items.map((i) => [i.key, i.nth ?? 0]), [['a', 0], ['b', 0], ['a', 1]]);
  assert.deepEqual(childrenWindowC(c, [{ key: 'a', nth: 1 }], 0, 10).items.map((i) => i.key), ['second']);
  assert.equal(resolvePath(r, [{ key: 'a', nth: 1 }, { key: 'second' }]).raw, '2');
  assert.deepEqual(atOffsetC(c, t.indexOf('second')).parts, [{ key: 'a', nth: 1 }, { key: 'second' }]);
  assert.deepEqual(locateC(c, [{ key: 'a', nth: 1 }]).index, 2);
  // (a large object: its keys indexed, the same answers)
  const big = '{' + Array.from({ length: 100 }, (_, i) => `"k${i}": ${i}`).join(', ') + ', "k7": "again"}';
  const bc = parseCompact(big);
  for (let n = 0; n < 3; n++) assert.equal(descC(bc, resolveC(bc, [{ key: 'k7', nth: 1 }])).preview, 'again');
  assert.equal(resolveC(bc, [{ key: 'k7', nth: 2 }]), -1);
  assert.equal(descC(bc, resolveC(bc, [{ key: 'k99' }])).preview, '99');
});

test('search folds a char whole: "İst" finds "İstanbul"', () => {
  const t = '{"city": "İstanbul", "d": "𐐀x"}';
  assert.equal(searchC(parseCompact(t), 'İst').length, searchTree(parse(t).root, 'İst').length);
  assert.equal(searchC(parseCompact(t), 'İst').length, 1);
  assert.equal(searchC(parseCompact(t), '𐐨').length, 1);
});

test('searchC: a capital sigma at a word\'s end folds to ς, as searchTree has it', () => {
  const t = '{"w": "ΟΔΟΣ", "x": "ΣΑ"}', c = parseCompact(t), r = parse(t).root;
  for (const q of ['οδος', 'οδοσ', 'ς', 'σα']) assert.deepEqual(searchC(c, q).map((m) => m.preview), searchTree(r, q).map((m) => m.preview), q);
});

test('the graph: each node carries its parts, which of a repeated key', () => {
  const t = '{"a": 111, "a": {"b": 1}}', g = graphModel(parse(t).root, [], 50);
  assert.deepEqual(g.nodes.map((n) => n.parts), [[], [{ key: 'a' }], [{ key: 'a', nth: 1 }], [{ key: 'a', nth: 1 }, { key: 'b' }]]);
});

// (selected past the cap: its first members drawn too -- the graph has no expand)
test('the graph: the selected node past the cap has its first members drawn, on both trees', () => {
  const src = JSON.stringify(Array.from({ length: 1000 }, (_, i) => ({ a: i, b: [i], c: 'x' })));
  const sel = [{ index: 500 }], kids = (g) => g.nodes.filter((n) => n.parts.length === 2 && n.parts[0].index === 500).map((n) => n.label);
  const g = graphModel(parse(src).root, [], 200, sel);
  assert.deepEqual(kids(g), ['a', 'b', 'c']);
  assert.deepEqual(graphModelC(parseCompact(src), [], 200, sel), g);
});

test('table cells: a string with a space at either end quoted, as a header is; csvC counts the shared "value" column', async () => {
  const { sharedCount } = await import('../js/csv.js');
  const t = '[{"s":"a"},{"s":"a "},{"s":"a\u00a0"},{"s":" "},{"s":"x y"}]', c = parseCompact(t);
  const want = [['a'], ['"a "'], ['"a\u00a0"'], ['" "'], ['x y']];
  assert.deepEqual(tableWindow(parse(t).root, [], 0, 10).rows, want); assert.deepEqual(tableWindowC(c, [], 0, 10).rows, want);
  const s = '[{"value":5},5,{"value":"5"},"5"]', cs = parseCompact(s);
  sharedCount.n = 0; csvC(cs, resolveC(cs, [])); assert.equal(sharedCount.n, 2);
});

test('table cells: quoted by the value\'s own ends, not the cut\'s', () => {
  const t = JSON.stringify([{ s: 'x'.repeat(119) + ' y' }, { s: 'z'.repeat(200) + ' ' }]), c = parseCompact(t);
  const rows = tableWindow(parse(t).root, [], 0, 10).rows;
  assert.equal(rows[0][0].startsWith('"'), false); assert.equal(rows[1][0].startsWith('"'), true);
  assert.deepEqual(tableWindowC(c, [], 0, 10).rows, rows);
});

test('depth: a key with no value counts as one with a gap for it, in both parsers', () => {
  for (const [t, d] of [['{"a"}', 1], ['{"a":}', 1], ['{"x": {"a"}}', 2], ['{"a": 1, "b"}', 1], ['{}', 0]]) { assert.equal(parse(t).stats.depth, d, t); assert.equal(parseLoose(t).depth, d, t); }
});

test('parseLoose: objects past the depth limit need no stack; locateAll is locate of each', async () => {
  const { spawnSync } = await import('node:child_process');
  const src = `import { parseLoose } from ${JSON.stringify(new URL('../js/json-compact.js', import.meta.url).href)};
    for (const [a, b] of [['{"a":', '}'], ['[', ']'], ['{a:', '}']]) { const c = parseLoose(a.repeat(5000) + '1' + b.repeat(5000)); if (!c.errors.some((e) => /deeper than 1000 levels/.test(e.message))) throw new Error(a); }`;
  const r = spawnSync(process.execPath, ['--stack-size=120', '--input-type=module', '-e', src], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const Q = await import('../js/compact-query.js'), T = await import('../js/tree-query.js'), { parse } = await import('../js/json-parse.js');
  const text = '{"a": [1, {"b": {"c": []}}], "a": {"x": 1}, "d": 2}', c = parseLoose(text), root = parse(text).root;
  const parts = [[{ key: 'a' }], [{ key: 'a' }, { index: 1 }], [{ key: 'a' }, { index: 1 }, { key: 'b' }], [{ key: 'a', nth: 1 }], [{ key: 'a' }, { index: 7 }], [{ key: 'zz' }], [{ key: 'd' }, { key: 'x' }]];
  const items = parts.map((p) => ({ up: -1, parts: p })); items.push({ up: 1, parts: [{ key: 'b' }] }, { up: 4, parts: [{ index: 0 }] });
  const all = [...parts, parts[2], [...parts[4], { index: 0 }]];
  const short = (l) => l && { desc: l.desc, index: l.index };
  assert.deepEqual(Q.locateAllC(c, items), all.map((p) => short(Q.locateC(c, p))));
  assert.deepEqual(T.locateAll(root, items), all.map((p) => short(T.locate(root, p))));
});

test('a bracket of the wrong kind past the depth limit: both parsers end', async () => {
  const { spawnSync } = await import('node:child_process');
  const at = (f) => JSON.stringify(new URL('../js/' + f, import.meta.url).href);
  const src = `import { parseLoose } from ${at('json-compact.js')}; import { parse } from ${at('json-parse.js')};
    const deep = '[{"a":'.repeat(550) + '1' + '}]'.repeat(550), i = deep.indexOf(']');
    for (const t of ['['.repeat(1001) + '}', '{"a":'.repeat(1001) + ']', '['.repeat(1001) + '}'.repeat(50) + ']'.repeat(1001), deep.slice(0, i) + deep.slice(i + 1), deep.slice(0, i) + ']' + deep.slice(i)]) {
      const a = parseLoose(t).errors.map((e) => e.offset + e.message).join(), b = parse(t).errors.map((e) => e.offset + e.message).join();
      if (a !== b) throw new Error(t.length + ' ' + a.slice(0, 300) + ' / ' + b.slice(0, 300)); }`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', src], { encoding: 'utf8', timeout: 20000 });
  assert.equal(r.status, 0, r.stderr || 'did not end');
});
