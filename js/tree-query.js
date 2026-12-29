// json.place worker-side tree queries: the tree stays in the worker; the main
// thread asks for windows of child descriptors, a path's location, or the node
// at a source offset. Descriptors are small (type, range, size, capped preview)
// so nothing clones the whole tree. Pure functions over the parsed tree.
import { resolvePath, formatPath, partsKey, keyPart, memberAt, lastMember } from './path.js';
import { parse } from './json-parse.js';
import { pickHint, HINT_SCAN } from './hint.js';
import { cutText, TABLE_MAX_COLS, SEL_KIDS } from './limits.js';
import { hiddenRe } from './hidden.js';

const PREVIEW = 200;

export function descOf(node) {
  if (!node) return null;
  const d = { type: node.type, start: node.start, end: node.end };
  if (node.type === 'object' || node.type === 'array') {
    d.size = node.size;
    if (node.type === 'object' && d.size) {
      const h = pickHint(node.children.slice(0, HINT_SCAN).map((m) => {
        const open = m.node.type === 'object' || m.node.type === 'array';
        return { key: m.key ?? '', type: m.node.type, preview: open ? undefined : descOf(m.node).preview };
      }));
      if (h !== undefined) d.hint = h;
    }
  } else if (node.type === 'string') {
    d.preview = node.value.length > PREVIEW ? cutText(node.value, PREVIEW) + '…' : node.value;
    d.len = node.value.length;
  } else if (node.type === 'number') d.preview = node.raw;
  else if (node.type === 'boolean') d.preview = String(node.value);
  else if (node.type === 'null') d.preview = 'null';
  else d.preview = 'invalid';
  return d;
}

// A window of a container's children: {total, items:[{key|index, desc}]}.
export function childrenWindow(root, parts, from, count) {
  const node = resolvePath(root, parts);
  if (!node || (node.type !== 'object' && node.type !== 'array')) return { total: 0, items: [] };
  const total = node.size;
  const lo = Math.max(0, from);
  const hi = Math.min(total, lo + Math.max(0, count));
  const items = [];
  if (node.type === 'object') {
    for (let i = lo; i < hi; i++) {
      const c = node.children[i], kp = keyPart(node.children, i);
      items.push({ index: i, key: c.key ?? '', ...(kp.nth ? { nth: kp.nth } : {}), desc: descOf(c.node) });
    }
  } else {
    for (let i = lo; i < hi; i++) items.push({ index: i, desc: descOf(node.children[i]) });
  }
  return { total, items };
}

// locate: the descriptor at a path plus every ancestor's index/size/type, so
// the main thread can expand the chain and compute the row without searching.
// (as heroWalkC, on the tree)
export function heroWalk(root, parts, dotted) {
  const out = parts.slice();
  let node = root;
  for (let i = 0; i < out.length && node; i++) {
    if (out[i].index !== undefined && node.type === 'object' && dotted[i]) out[i] = { key: String(out[i].index) };
    const p = out[i];
    if (p.index !== undefined) { if (node.type !== 'array' || p.index >= node.size) break; node = node.children[p.index]; }
    else { if (node.type !== 'object') break; const m = p.nth !== undefined ? memberAt(node.children, p.key, p.nth) : (lastMember(node.children, p.key) || { i: -1 }).i; if (m < 0) break; node = node.children[m].node; } // (a repeated key: its last)
  }
  return out;
}
// each of many nodes' descriptor and place in its parent, or null: { up, parts } -- parts from the item at up in the
// list, an earlier one, or from the root (-1). (The tree's open containers after an edit: a locate each, 600 deep, took 6 s)
export function locateAll(root, items) {
  const at = [];
  return items.map(({ up, parts }) => {
    let node = up < 0 ? root : at[up], index = 0;
    for (const p of parts) {
      if (!node || node.type !== (p.index !== undefined ? 'array' : 'object')) { node = null; break; }
      index = p.index !== undefined ? p.index : memberAt(node.children, p.key, p.nth || 0);
      node = index < 0 || index >= node.size ? null : p.index !== undefined ? node.children[index] : node.children[index].node;
    }
    at.push(node || null);
    return node ? { desc: descOf(node), index } : null;
  });
}
export function locate(root, parts) {
  if (!root) return null;
  const ancestors = [];
  let node = root;
  let index = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    let childIndex = -1;
    let next = null;
    if (p.index !== undefined) {
      if (node.type !== 'array' || p.index >= node.size) return null;
      childIndex = p.index; next = node.children[p.index];
    } else {
      if (node.type !== 'object') return null;
      childIndex = memberAt(node.children, p.key, p.nth || 0);
      if (childIndex < 0) return null;
      next = node.children[childIndex].node;
    }
    ancestors.push({
      path: partsKey(parts.slice(0, i)),
      parts: parts.slice(0, i),
      index: childIndex, size: node.size, type: node.type, desc: descOf(node),
    });
    node = next; index = childIndex;
  }
  return { desc: descOf(node), ancestors, index, parts };
}

// atOffset: binary-search descent (children are in source order). Returns the
// deepest node containing the offset, with its path.
export function atOffset(root, offset) {
  if (!root || offset < root.start || offset > root.end) return null; // (its end too, as a member's)
  let node = root;
  const parts = [];
  for (;;) {
    if (node.type === 'object') {
      const cs = node.children;
      let lo = 0, hi = cs.length - 1, idx = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (cs[mid].keyStart <= offset) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
      if (idx >= 0 && offset <= cs[idx].node.end) { /* (<=: a caret just after a value is at it -- compact-query.js the same) */ parts.push(keyPart(cs, idx)); node = cs[idx].node; continue; }
      return { parts, desc: descOf(node) };
    }
    if (node.type === 'array') {
      const cs = node.children;
      let lo = 0, hi = cs.length - 1, idx = -1;
      while (lo <= hi) { const mid = (lo + hi) >> 1; if (cs[mid].start <= offset) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
      if (idx >= 0 && offset <= cs[idx].end) { parts.push({ index: idx }); node = cs[idx]; continue; }
      return { parts, desc: descOf(node) };
    }
    return { parts, desc: descOf(node) };
  }
}

// toPlain: the whole tree as a plain JS value (for Ajv validation). Bounded by
// the document size; user-triggered.
// a member set as JSON.parse sets it: "__proto__" is an own property (a plain
// assignment would set the object's prototype and drop the member)
export function setMember(o, key, v) {
  if (key === '__proto__') Object.defineProperty(o, key, { value: v, enumerable: true, writable: true, configurable: true });
  else o[key] = v;
}
// A number's raw text as a value: exact, an integer that a Number does not
// give back -- its shortest decimal is another value -- is a BigInt (for diff
// and JSONPath: 9007199254740993 is not 9007199254740992), in whatever
// spelling (9.007199254740993e15 too); every other is a Number, 1e23 and
// 6.02e23 as written; and one no Number or BigInt holds -- more digits than a
// double keeps (0.10000000000000000001 is not 0.1), past its range (1e400,
// 1e-400), or an integer of more than 1000 digits -- is a Decimal, its digits
// exact. The choice depends on the value only, so one value is always one type
// (1e16 === 10000000000000000). Compare numbers of any of the three by
// numCompare. Not exact: a Number (Ajv validates Numbers).
const NUM_PARTS = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;
// (sign, significant digits, exponent: the decimal value, trailing zeros out)
function decimal(raw) {
  const m = NUM_PARTS.exec(raw);
  if (!m) return null;
  const frac = m[3] || '';
  // (the exponent a Number while exact, else a BigInt: 1e9007199254740993)
  const big = m[4] && m[4].replace(/^[+-]?0*/, '').length > 15;
  let digits = (m[2] + frac).replace(/^0+/, ''), e = big ? BigInt(m[4]) - BigInt(frac.length) : Number(m[4] || 0) - frac.length;
  if (!digits) return { neg: '', digits: '0', e: 0 };
  const z = digits.length - digits.replace(/0+$/, '').length;
  return { neg: m[1], digits: digits.slice(0, digits.length - z), e: big ? e + BigInt(z) : e + z };
}
// a number's value as a key: 1, 1.0, 1E0 and 10e-1 the same, -0 as 0
export function numberKey(raw) {
  const d = decimal(raw);
  return d ? (d.digits === '0' ? '0' : d.neg + d.digits + 'e' + d.e) : raw;
}
export function numberOf(raw, exact) {
  const n = Number(raw);
  if (!exact) return n;
  const finite = Number.isFinite(n);
  // (at most 15 chars: at most 15 significant digits, which a double gives
  // back -- unless out of its normal range, 1e-400 a 0 -- and an integer
  // written as one, under 2^53, is exact)
  const normal = finite && (n === 0 ? !/[1-9]/.test(raw.replace(/[eE].*$/, '')) : Math.abs(n) >= 2.2250738585072014e-308);
  if (normal && (raw.length <= 15 || (Math.abs(n) < 2 ** 53 && /^-?\d+$/.test(raw)))) return n; // (written as an integer: 11091.0000000000000000000001 is a Number 11091, not the value)
  const s = String(n); // (written as JS writes it -- 1.5e+300: the value is the Number's)
  if (normal && (raw === s || (s.length > 2 && raw.length === s.length - 1 && raw === s.replace('e+', 'e')))) return n;
  const d = decimal(raw);
  if (!d) return n;
  const back = normal ? decimal(s.replace('e+', 'e')) : null;
  if (back && back.digits === d.digits && back.e === d.e) return n; // (the Number's shortest decimal is the value)
  if (typeof d.e === 'number' && d.e >= 0 && d.digits.length + d.e <= 1000) return BigInt(d.digits) * 10n ** BigInt(d.e) * (d.neg ? -1n : 1n);
  return new Decimal(d);
}
// a number no Number or BigInt holds: sign, significant digits, exponent
export class Decimal {
  constructor({ neg, digits, e }) { this.neg = digits !== '0' && !!neg; this.digits = digits; this.e = digits === '0' ? 0 : e; }
  // (as JSON: d.ddd e N, the value exactly)
  toString() {
    const { digits: d, e } = this, x = typeof e === 'bigint' ? e + BigInt(d.length - 1) : e + d.length - 1;
    return (this.neg ? '-' : '') + d[0] + (d.length > 1 ? '.' + d.slice(1) : '') + (x ? 'e' + x : '');
  }
  toJSON() { return this.toString(); }
}
const isNumeric = (v) => typeof v === 'number' || typeof v === 'bigint' || v instanceof Decimal;
export { isNumeric };
// a Number, BigInt or Decimal as { neg, digits, e }
function decimalOf(v) {
  if (v instanceof Decimal) return v;
  if (typeof v === 'bigint') return decimal(String(v));
  return decimal(String(v).replace('e+', 'e')); // (a Number: its shortest decimal, the literal it came from)
}
// -1, 0 or 1: a before, equal to or after b, by value (-0 is 0); NaN if
// either is no number
export function numCompare(a, b) {
  if (!isNumeric(a) || !isNumeric(b)) return NaN;
  if (!(a instanceof Decimal) && !(b instanceof Decimal)) return a < b ? -1 : a > b ? 1 : 0;
  const x = decimalOf(a), y = decimalOf(b);
  const sx = x.digits === '0' ? 0 : x.neg ? -1 : 1, sy = y.digits === '0' ? 0 : y.neg ? -1 : 1;
  if (sx !== sy) return sx < sy ? -1 : 1;
  if (sx === 0) return 0;
  // (magnitudes: the place of the first digit, then the digits)
  const mx = BigInt(x.e) + BigInt(x.digits.length), my = BigInt(y.e) + BigInt(y.digits.length);
  let c = mx !== my ? (mx < my ? -1 : 1) : 0;
  if (!c) { const n = Math.max(x.digits.length, y.digits.length); const dx = x.digits.padEnd(n, '0'), dy = y.digits.padEnd(n, '0'); c = dx < dy ? -1 : dx > dy ? 1 : 0; }
  return sx * c;
}
export function toPlain(node, exact = false) {
  if (!node) return null;
  switch (node.type) {
    case 'object': { const o = {}; for (const c of node.children) setMember(o, c.key ?? '', toPlain(c.node, exact)); return o; }
    case 'array': return node.children.map((n) => toPlain(n, exact));
    case 'string': return node.value;
    case 'number': return numberOf(node.raw, exact);
    case 'boolean': return node.value;
    default: return null;
  }
}

// tableWindow: columns (union of keys over sampled object items) and a window
// of rows for an array-of-objects table view.
const tableCols = new WeakMap(); // array node -> its columns
export function tableWindow(root, parts, from, count) {
  const node = resolvePath(root, parts);
  if (!node || node.type !== 'array') return { columns: [], total: 0, rows: [], isTable: false };
  // (every item's keys, read once per array node: tableWindowC's)
  let tc = tableCols.get(node);
  if (!tc) {
    const cols = []; const seen = new Set(); let objCount = 0;
    for (const el of node.children) {
      if (el.type === 'object') { objCount++; for (const c of el.children) { const k = c.key ?? ''; if (!seen.has(k)) { seen.add(k); cols.push(k); } } }
    }
    // (an item that is no object: in the "value" column, as CSV has it -- its
    // row was blank)
    if (objCount && objCount < node.children.length && !seen.has('value')) cols.push('value');
    // (an array of arrays: a column per position, as CSV has it -- the table
    // showed "[3]" in one column, Export CSV the elements)
    let width = 0; if (!objCount) for (const el of node.children) if (el.type === 'array' && el.children.length > width) width = el.children.length;
    tc = { cols, objCount, mixed: objCount > 0 && objCount < node.children.length, width, valueKey: seen.has('value') };
    tableCols.set(node, tc);
  }
  // (objects with no members: rows, in a "value" column -- "Not an array" was said of one)
  const objCount = tc.objCount, rowsMode = !objCount && tc.width > 0, allColumns = rowsMode ? Array.from({ length: tc.width }, (_, i) => `column ${i + 1}`) : objCount && tc.cols.length ? tc.cols : ['value'];
  // (past the cap the "value" column keeps its place, the last: cut off, the
  // items that are no object were blank again)
  const columns = allColumns.length <= TABLE_MAX_COLS ? allColumns : tc.mixed && allColumns.indexOf('value') >= TABLE_MAX_COLS - 1 ? [...allColumns.slice(0, TABLE_MAX_COLS - 1), 'value'] : allColumns.slice(0, TABLE_MAX_COLS); // ("value" once: an object's own, in the first 999, stays where it is)
  const total = node.size;
  const lo = Math.max(0, from), hi = Math.min(total, lo + Math.max(0, count));
  const rows = [];
  // (a row's members by key, once: per column, every key walked again)
  for (let i = lo; i < hi; i++) {
    const el = node.children[i];
    if (rowsMode) { rows.push(columns.map((_, j) => (el.type === 'array' ? (el.children[j] ? cellText(el.children[j]) : '') : j === 0 ? cellText(el) : ''))); continue; }
    // (an empty object, where "value" is no key: shown there, {0} -- [{},{},{}] was a column of blanks, as if data were missing)
    if (el.type !== 'object' || (!el.children.length && !tc.valueKey)) { rows.push(columns.map((col) => (col === 'value' ? cellText(el) : ''))); continue; }
    const at = new Map(); for (const m of el.children) at.set(m.key ?? '', m); // (a repeated key: its last member)
    rows.push(columns.map((col) => { const m = at.get(col); return m ? cellText(m.node) : ''; }));
  }
  return { columns, columnsTotal: allColumns.length, total, rows, isTable: objCount > 0 || rowsMode, rowsMode };
}

function tableCell(el, col) {
  if (col === 'value' && el.type !== 'object') return cellText(el);
  if (el.type !== 'object') return '';
  const c = el.children.findLast((c) => (c.key ?? '') === col); // (a repeated key: its last member, as JSON.parse, CSV, JSONPath and diff read it)
  return c ? cellText(c.node) : '';
}

// (a string that reads as another type -- "null", "", "1", "NaN", "+1" -- quoted in a cell,
// as the tree quotes it: it looked as null, a missing member, a number. One
// of spaces alone quoted too; invisible characters by code point, <U+200B>.
// Cut first: a 1 MB "1000…" quoted whole took 12 s to draw; the cut part
// tested, so 200 digits are quoted as the tree quotes them)
// (and "{3}", "[2]": a nested object's and array's own marks)
const LOOKS_TYPED = /^(?:|"[^]*"|null|true|false|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?(?:NaN|Infinity)|\{\d+\}|\[\d+\])$/;
const HIDDEN = hiddenRe(); // (hidden.js: the one list)
const cellString = (v) => {
  const long = v.length > 120, t = long ? cutText(v, 120) : v;
  // (quoted as it is: a string in quotes itself -- "\"\"" beside "" -- and its hidden characters by code point, a BOM alone was "")
  // (a space at either end quoted too, as the headers quote a key: "a", "a " and "a\u00a0" read as one -- the value's
  // ends, not the cut's: 119 x's and " y", cut at its space, read as ending in one)
  if (/\s/.test(v[0] || '') || /\s/.test(v[v.length - 1] || '') || LOOKS_TYPED.test(t.trim()) || LOOKS_TYPED.test(t.replace(HIDDEN, '').trim())) { /* (its breaks and tabs as the other cells and the headers show them: "\"\t\"" was an escape beside ⇥) */ const q = '"' + t.replace(/[\\"]/g, '\\$&').replace(/\r\n|[\n\r]/g, '⏎').replace(/\t/g, '⇥').replace(HIDDEN, (c) => '<U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '>') + '"'; return long ? q.slice(0, -1) + '…' : q; }
  // (the code points counted in the cut: 120 NULs drew 961 characters)
  // (line breaks and tabs shown, as the tree shows them: "a\nb", "a\tb" and "a b" were one)
  const r = t.replace(/\r\n|[\n\r]/g, '⏎').replace(/\t/g, '⇥').replace(HIDDEN, (c) => '<U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '>');
  if (r.length <= 120) return r + (long ? '…' : '');
  let cut = r.slice(0, 120); const lt = cut.lastIndexOf('<U+'); if (lt >= 0 && lt > cut.length - 9 && cut.indexOf('>', lt) < 0) cut = cut.slice(0, lt); // (a cut token only: the text's own "<U+" kept)
  return cutText(cut, cut.length) + '…';
};
function cellText(n) {
  switch (n.type) {
    case 'string': return cellString(n.value);
    case 'number': return n.raw;
    case 'boolean': return String(n.value);
    case 'null': return 'null';
    case 'object': return `{${n.size}}`;
    case 'array': return `[${n.size}]`;
    default: return '';
  }
}

// graphModel: a bounded node-link tree for the graph view. DFS from the node at
// parts, capped at maxNodes so a large document stays renderable. Each node
// carries its path (for selection), label, type and depth; a scalar its value's
// preview (descOf's), which the node shows after its label.
export function graphModel(root, parts, maxNodes = 200, sel = null, walk = graphWalk) {
  const start = resolvePath(root, parts);
  if (!start) return { nodes: [], links: [], truncated: false };
  return walk({ sel,
    root: start, parts,
    kids: (node) => (node.type === 'object' || node.type === 'array' ? node.children : null),
    child: (node, kids, i) => (node.type === 'object'
      ? { node: kids[i].node, part: keyPart(kids, i), label: kids[i].key ?? '' }
      : { node: kids[i], part: { index: i }, label: String(i) }),
    info: (node) => ({ type: node.type, size: node.size ?? 0, preview: node.type !== 'object' && node.type !== 'array' ? descOf(node).preview : undefined }),
  }, maxNodes);
}
// The graph's DFS, preorder, children in order, over any tree (t: its root
// and parts, kids(node) -> a child list or null, child(node, kids, i) ->
// {node, part, label}, info(node)): a node's children are read one at a
// time, as the walk reaches them -- stopping at maxNodes reads ~maxNodes,
// not every child of each node visited (925 ms for a 1e6-key root before).
// Breadth first (depth first, a 300-deep first branch took all 200 and the
// root's other members were not drawn), and the selected node's ancestors
// and itself always among them (t.sel: its parts below t.root's -- item 250
// of 300 was never drawn, the path bar naming it). The walk stops at
// maxNodes less the chain still to come; the chain is added after.
const samePart = (a, b) => (a.index !== undefined ? a.index === b.index : a.key === b.key && (a.nth ?? 0) === (b.nth ?? 0));
// the arrays under a node that is none, largest first (the table's list): objects walked breadth first, an array's items
// not -- 12 features' coordinates came before "features" itself -- and 10,000 members of each, 200,000 in all, read at most
export function arraysWalk(t) {
  const found = [], queue = [[t.root, t.parts]];
  let left = 200000, cut = false, q = 0;
  for (; q < queue.length && left > 0; q++) {
    const [node, parts] = queue[q], kids = t.kids(node) || []; // (the document one text or number: it threw, and the table said to select an array in it)
    for (let i = 0; i < kids.length; i++) {
      if (left-- <= 0 || i >= 10000) { cut = true; break; }
      const ch = t.child(node, kids, i); if (!t.kids(ch.node)) continue;
      const { type, size } = t.info(ch.node), p = [...parts, ch.part];
      if (type !== 'array') queue.push([ch.node, p]); else if (size) found.push({ parts: p, size });
    }
  }
  if (q < queue.length) cut = true;
  found.sort((a, b) => b.size - a.size);
  return { arrays: found.slice(0, 6), of: found.length, cut };
}
export function graphWalk(t, maxNodes) {
  const nodes = [], links = [];
  let truncated = false;
  const chain = t.sel ? t.sel.slice(t.parts.length) : [];
  // (a step as keyPart writes it: {key}, {key, nth} past the first, {index})
  const norm = (p) => (p.index !== undefined ? { index: p.index } : p.nth ? { key: p.key, nth: p.nth } : { key: p.key });
  // (the chain's nodes not drawn yet: room kept for those only -- all of it
  // kept, a 199-node document with $.b[0] selected lost b[196] to the note)
  const want = new Set(); { let p = t.parts.map(norm); for (const s of chain) { p = [...p, norm(s)]; want.add(JSON.stringify(p)); } }
  let owed = want.size;
  const seen = new Map(); // (a node's parts key -> its id: the chain's nodes already drawn)
  const visit = (node, parts, depth, parentId, label, pos) => {
    const myId = nodes.length, f = t.info(node);
    const n = { id: myId, label, type: f.type, depth, path: formatPath(parts), parts, size: f.size }; // (parts: which of a repeated key, as path cannot say)
    if (pos !== undefined) n.pos = pos; // (its place among all its siblings: a key's, as an item's index)
    if (f.preview !== undefined) n.preview = f.preview;
    const k = JSON.stringify(parts.map(norm));
    nodes.push(n); seen.set(k, myId); if (want.has(k)) owed--;
    if (parentId !== null) links.push({ source: parentId, target: myId });
    const kids = t.kids(node);
    return kids && kids.length ? { node, kids, parts, depth, id: myId, i: 0 } : null;
  };
  const queue = [];
  const last = t.parts[t.parts.length - 1];
  const top = visit(t.root, t.parts, 0, null, !last ? 'root' : last.index !== undefined ? String(last.index) : last.key ?? '');
  if (top) queue.push(top);
  for (let q = 0; q < queue.length; q++) {
    const fr = queue[q];
    while (fr.i < fr.kids.length) {
      if (nodes.length + owed >= maxNodes) { truncated = true; break; }
      const ch = t.child(fr.node, fr.kids, fr.i++);
      const next = visit(ch.node, [...fr.parts, ch.part], fr.depth + 1, fr.id, ch.label, fr.i - 1);
      if (next) queue.push(next);
    }
    if (truncated) break;
  }
  // the chain: each step found among its parent's children (read afresh)
  let node = t.root, parts = t.parts, id = 0, reached = true;
  for (let d = 0; d < chain.length; d++) {
    const kids = t.kids(node); if (!kids) { reached = false; break; }
    let found = null, at = 0;
    for (let i = 0; i < kids.length; i++) { const ch = t.child(node, kids, i); if (samePart(ch.part, chain[d])) { found = ch; at = i; break; } }
    if (!found) { reached = false; break; }
    const p = [...parts, found.part], key = JSON.stringify(p.map(norm));
    let cid = seen.get(key);
    if (cid === undefined) { visit(found.node, p, d + 1, id, found.label, at); cid = nodes.length - 1; truncated = true; }
    node = found.node; parts = p; id = cid;
  }
  // (and the selected node's first children: selected past the cap, its
  // "+3" stayed -- the graph has no expand, and its members were never drawn)
  const kids = reached && chain.length ? t.kids(node) : null;
  if (kids) for (let i = 0; i < kids.length && i < SEL_KIDS; i++) {
    const ch = t.child(node, kids, i), p = [...parts, ch.part];
    if (!seen.has(JSON.stringify(p.map(norm)))) { visit(ch.node, p, chain.length + 1, id, ch.label, i); truncated = true; }
  }
  return { nodes, links, truncated };
}

// collectTexts: the consecutive top-level JSON values of a text (jq's output:
// one or several, newline-separated), each as its own text, exactly as written
// (a big integer or 1.10 as jq passed it through). Stops at one that is not
// JSON.
export function collectTexts(text) {
  const values = [];
  let rest = String(text ?? '');
  while (rest.trim()) {
    const r = parse(rest);
    if (!r.root || r.root.end <= r.root.start) break;
    const t = rest.slice(r.root.start, r.root.end);
    if (!parse(t).ok) break; // (a value read past an error: no JSON)
    values.push(t);
    rest = rest.slice(r.root.end);
  }
  return values;
}
// the document a jq result makes: its one value, or its values as an array
// (each value's lines indented one level: a JSON string holds no raw newline)
export function resultDocument(texts) {
  if (texts.length === 1) return texts[0] + '\n';
  return '[\n' + texts.map((t) => '  ' + t.replace(/\n/g, '\n  ')).join(',\n') + '\n]\n';
}
// A path read as a plain value reads it (JSONPath, diff: a repeated key's
// last member wins) as the tree's parts: each key step without nth names that
// key's last member (a step with nth, 0 too, is that member). A path not in
// the tree comes back as it is.
export function lastParts(root, parts) {
  let node = root;
  const out = [];
  for (const p of parts) {
    if (!node) return parts;
    if (p.index !== undefined || p.nth !== undefined) { out.push(p); node = p.index !== undefined ? (node.type === 'array' ? node.children[p.index] : null) : node.type === 'object' ? (node.children[memberAt(node.children, p.key, p.nth)] || {}).node : null; continue; }
    if (node.type !== 'object') return parts;
    const m = lastMember(node.children, p.key);
    if (!m) return parts;
    out.push(m.nth ? { key: p.key, nth: m.nth } : { key: p.key });
    node = node.children[m.i].node;
  }
  return out;
}
