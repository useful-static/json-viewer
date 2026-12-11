import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse } from '../js/json-parse.js';
import { parseCompact, lineCol, BAIL } from '../js/json-compact.js';
import { view, plainOf, descC, childrenWindowC, locateC, atOffsetC, tableWindowC, formatC, formatCompact } from '../js/compact-query.js';
import { toPlain, graphModel } from '../js/tree-query.js';
import { resolvePath } from '../js/path.js';
import { searchTree } from '../js/fuzzy.js';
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
function check(src, label) {
  const p = parse(src);
  const c = parseCompact(src);
  assert.deepEqual(plainOf(view(c, 0)), p.root, `${label}: view = parse() tree`);
  // the whole-tree features answer the same on a view as on parse()'s tree
  // (what the worker posts of a match: everything but the node object)
  const sent = (ms) => ms.map(({ path, kind, score, preview }) => ({ path, kind, score, preview }));
  for (const q of ['a', 'k', 'x', 'doc', '1']) assert.deepEqual(sent(searchTree(view(c, 0), q, { cap: 50 })), sent(searchTree(p.root, q, { cap: 50 })), `${label}: search ${q}`);
  assert.deepEqual(inferDocumentSchema(view(c, 0)), inferDocumentSchema(p.root), `${label}: document schema`);
  assert.deepEqual(toPlain(view(c, 0)), toPlain(p.root), `${label}: toPlain`);
  assert.deepEqual(graphModel(view(c, 0), [], 200), graphModel(p.root, [], 200), `${label}: graph`);
  every(p.root, (_, parts) => {
    const v = resolvePath(view(c, 0), parts);
    const node = resolvePath(p.root, parts); // (a repeated key resolves to its first member, on both sides)
    const at = `${label} ${JSON.stringify(parts)}`;
    assert.deepEqual(inferSchema(v), inferSchema(node), `${at}: schema`);
    assert.deepEqual(relatedValues(view(c, 0), parts), relatedValues(p.root, parts), `${at}: census`);
    assert.equal(toCSV(v), toCSV(node), `${at}: csv`);
  });
  assert.deepEqual({ nodes: c.nodes, bytes: src.length, depth: c.depth }, p.stats, `${label}: stats`);
  assert.deepEqual(warningsOf(c), p.errors, `${label}: warnings`);
  assert.deepEqual(descC(c, 0), descOf(p.root), `${label}: root desc`);
  every(p.root, (node, parts) => {
    const at = `${label} ${JSON.stringify(parts)}`;
    assert.deepEqual(locateC(c, parts), locate(p.root, parts), `${at}: locate`);
    assert.deepEqual(childrenWindowC(c, parts, 0, 50), childrenWindow(p.root, parts, 0, 50), `${at}: children`);
    assert.deepEqual(childrenWindowC(c, parts, 1, 2), childrenWindow(p.root, parts, 1, 2), `${at}: children window`);
    assert.deepEqual(tableWindowC(c, parts, 0, 20), tableWindow(p.root, parts, 0, 20), `${at}: table`);
  });
  for (let off = -1; off <= src.length; off++) assert.deepEqual(atOffsetC(c, off), atOffset(p.root, off), `${label} @${off}: atOffset`);
  for (const opts of [{ indent: 2 }, { indent: 4 }, { minify: true }]) {
    assert.equal(formatC(c, opts), format(p.root, opts), `${label} ${JSON.stringify(opts)}: formatC`);
    // the tree built while writing = parsing the written text back
    const fc = formatCompact(c, opts);
    assert.deepEqual(fc.compact, parseCompact(fc.text), `${label} ${JSON.stringify(opts)}: formatCompact tree`);
  }
}

test('compact tree = parse() on the fixtures', () => { for (const [f, src] of fixtures()) check(src, f); });
test('compact tree = parse() on a generated document', () => check(generatedDoc(), 'generated'));
test('compact tree = parse() on scalars and empties', () => { for (const s of scalars) check(s, JSON.stringify(s)); });

test('parseCompact bails on what is not strict JSON (the full parser reports it)', () => {
  const bad = ['', ' ', '[1,]', '{"a":1,}', '{a:1}', "['x']", '[01]', '[1.]', '[.5]', '[1e]', '[-]', 'NaN', '[Infinity]', '"\\x"', '"\\u12G4"',
    '"a\nb"', '"\u0001"', '"open', '[1', '{"a"', '{"a":}', '[1] [2]', 'tru', 'nul', '[true false]', '[' .repeat(1002) + ']'.repeat(1002)];
  for (const s of bad) {
    assert.throws(() => parseCompact(s), (e) => e === BAIL, JSON.stringify(s.slice(0, 30)));
    assert.ok(!parse(s).ok, `parse() also rejects ${JSON.stringify(s.slice(0, 30))}`);
  }
});
