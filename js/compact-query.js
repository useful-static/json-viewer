// json.place queries over the compact tree (json-compact.js): the hot ones --
// a window of children, a path's location, the node at an offset, a table
// window -- read the typed arrays directly; view() presents any node in the
// object shape parse() returns, built lazily, for the user-triggered whole-tree
// features (search, schema, CSV, diff...). A view lives for one request: the
// worker makes a fresh one each time, so browsing never rebuilds the object
// tree the compact form replaced.
import { OBJ, ARR, STR, NUM, TRUE, FALSE, NUL, ERR, lineCol, settle, startC, endC, keyStartC } from './json-compact.js';
import { partsKey, placeIn } from './path.js';
import { fuzzyScorer, topMatches, fold, isMark, matchPreview } from './fuzzy.js';
import { csvCell, csvString, csvNumber, csvHeader, csvRoom, dupCount, missingCount, sharedCount } from './csv.js';
import { yamlString, yamlNumber, LONG_KEY } from './yaml.js';
import { setMember, numberOf, graphWalk, descOf } from './tree-query.js';
import { pickHint, HINT_SCAN } from './hint.js';
import { cutText, TABLE_MAX_COLS } from './limits.js';
import { hiddenRe } from './hidden.js';

const NAMES = [null, 'object', 'array', 'string', 'number', 'boolean', 'boolean', 'null', 'error'];
const PREVIEW = 200;

// offset just past the string that starts (with its '"') at s
export function strEnd(text, s) {
  let i = s + 1;
  for (;;) {
    const c = text.charCodeAt(i++);
    if (c === 34) return i;
    if (c === 92) i++;
  }
}
export function strValue(text, s, e) {
  const body = text.slice(s + 1, e - 1);
  return body.indexOf('\\') < 0 ? body : JSON.parse(text.slice(s, e));
}
// a tree from parseLoose holds the keys and string values that are not their
// literal (recovered from bad text) in c.keys / c.vals
// (an edited tree may hold its offset shift: json-compact settle -- these point
// reads add it; a reader of the whole tree settles first)
const keyOf = (c, id) => { if (c.keys && c.keys.has(id)) return c.keys.get(id); const ks = keyStartC(c, id); return strValue(c.text, ks, strEnd(c.text, ks)); };
// (a member's key as a part names it: one that recovered to nothing is '')
const memberKey = (c, k) => ((c.keyStart[k] < 0 && !(c.keys && c.keys.has(k))) ? '' : (keyOf(c, k) ?? ''));
const valueOf = (c, id) => (c.vals && c.vals.has(id) ? c.vals.get(id) : strValue(c.text, startC(c, id), endC(c, id)));
const rawOf = (c, id) => c.text.slice(startC(c, id), endC(c, id));

// fuzzy search (fuzzy.js searchTree's result, from the typed arrays): the
// same walk -- document order, a member's key then its value, the same early
// stop -- without building the object view. A key or value is decoded and
// scored only when its source text holds the query's chars in order (case
// folded): most do not, and that check allocates nothing.
// (one character's fold, kept: fold's tests for each character of a 26 MB
// accented text ran searchC at 740% of its time before)
const folded = new Map();
function foldChar(ch) {
  let f = folded.get(ch);
  if (f === undefined) { if (folded.size > 8192) folded.clear(); f = fold(ch); folded.set(ch, f); }
  return f;
}
export function searchC(c, query, opts = {}) {
  settle(c);
  const cap = Math.max(1, opts.cap ?? 500);
  const top = topMatches(cap), score = fuzzyScorer(query); // (the cap best over the whole tree: fuzzy.js)
  const text = c.text;
  const lq = fold(query), q = Array.from({ length: lq.length }, (_, i) => lq.charCodeAt(i)); // (code units, as maybe reads; final sigma folded, as fuzzyScore folds it)
  // [from, to) of the source might hold q as a subsequence (escapes: always
  // maybe); a char past ASCII is folded whole, as fuzzyScore's toLowerCase
  // folds it ("İ" is two chars lower case; a pair is one char). Σ folds by
  // where it stands in the word (σ, or ς at its end: the one fold that looks
  // at context): either one passes
  const maybe = (from, to) => {
    let qi = 0;
    for (let i = from; i < to && qi < q.length; i++) {
      const code = text.charCodeAt(i);
      if (code === 92) return true;
      if (code === 0xdf || code === 0x1e9e || (code >= 0xfb00 && code <= 0xfb06) || isMark(code)) return true; // (ß, an accent apart: folded with their neighbours -- the scorer says)
      if (code < 128) { if ((code >= 65 && code <= 90 ? code + 32 : code >= 9 && code <= 13 ? 32 : code) === q[qi]) qi++; continue; } // (a tab, a line break: a space, as fold has them)
      if (code === 0x3a3 || code === 0x3c2) { if (q[qi] === 0x3c3) qi++; continue; }
      if (code === 0x131) { if (q[qi] === 105) qi++; continue; } // (dotless ı as i, as fold has it)
      if (code >= 0xff01 && code <= 0xff5e) { const a = code - 0xfee0; if ((a >= 65 && a <= 90 ? a + 32 : a) === q[qi]) qi++; continue; } // (full-width, folded as ASCII)
      const pair = code >= 0xd800 && code < 0xdc00 && i + 1 < to && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00;
      const l = foldChar(text.slice(i, pair ? i + 2 : i + 1)); // (as the scorer folds it: é as e, a no-break space as a space)
      if (pair) i++;
      for (let j = 0; j < l.length && qi < q.length; j++) if (l.charCodeAt(j) === q[qi]) qi++;
    }
    return qi === q.length;
  };
  const parts = [];
  let total = 0; // (every match counted, as searchTree counts them)
  const consider = (str, kind) => {
    const sc = score(str);
    if (sc !== null) total++;
    if (sc !== null && top.wants(sc)) top.add({ path: parts.map((x) => (x.pid !== undefined ? keyPartC(c, x.pid, x.pos, x.k) : x)), kind, score: sc, preview: matchPreview(str, score.at || 0) });
  };
  const walk = (id) => {
    const t = c.type[id];
    if (t === OBJ) {
      for (let k = c.first[id], pos = 0; k >= 0; k = c.next[k], pos++) {
        const recovered = c.keys && c.keys.has(k), ks = c.keyStart[k];
        let key;
        if (recovered) key = c.keys.get(k);
        else if (ks >= 0) { const ke = strEnd(text, ks); if (maybe(ks + 1, ke - 1)) key = strValue(text, ks, ke); else key = null; }
        // (a key's text only when a match needs it; a member with no key at all, in a
        // recovered tree, is '' and never a match -- as searchTree has it)
        // (its part made for a match: which member of a repeated key -- keyPartC)
        parts.push({ pid: id, pos, k });
        if (key != null) consider(key, 'key');
        walk(k);
        parts.pop();
      }
    } else if (t === ARR) {
      let i = 0;
      for (let k = c.first[id]; k >= 0; k = c.next[k], i++) {
        parts.push({ index: i });
        walk(k);
        parts.pop();
      }
    } else if (t === STR) {
      if ((c.vals && c.vals.has(id)) || maybe(c.start[id] + 1, c.end[id] - 1)) consider(valueOf(c, id), 'value');
    } else if (t === NUM) {
      if (maybe(c.start[id], c.end[id])) consider(rawOf(c, id), 'value');
    } else if (t === TRUE || t === FALSE || t === NUL) {
      if (maybe(c.start[id], c.end[id])) consider(t === TRUE ? 'true' : t === FALSE ? 'false' : 'null', 'value'); // (fuzzy.js's)
    }
  };
  walk(0);
  return Object.assign(top.result(), { total });
}

// CSV of the node at id (csv.js toCSV's answer, from the typed arrays): columns
// over every item; each item's members read once, a key to its column
// through a Map (a repeated key: its last member, as toCSV's findLast has it)
export function csvC(c, id) {
  settle(c);
  if (id < 0) return '';
  const items = c.type[id] === ARR ? childIds(c, id) : [id];
  // (csv.js: an array of arrays, no object among them -- rows of elements)
  if (items.length && !items.some((x) => c.type[x] === OBJ) && items.some((x) => c.type[x] === ARR && c.count[x])) return arrayRowsC(c, items);
  const cols = [], col = new Map(), own = new Set(); // (own: a row's keys -- a repeated one counted, as csv.js counts it)
  let objectItems = 0, scalars = 0;
  for (let i = 0; i < items.length; i++) {
    if (c.type[items[i]] !== OBJ) { scalars++; continue; } // (an array among objects: "value", as its JSON)
    objectItems++;
    own.clear(); own.dup = false; // (rows counted, not keys)
    for (let k = c.first[items[i]]; k >= 0; k = c.next[k]) { const key = keyOf(c, k) ?? ''; if (own.has(key)) { if (!own.dup) { own.dup = true; dupCount.n++; } } else own.add(key); if (!col.has(key)) { col.set(key, cols.length); cols.push(key); } }
  }
  if (objectItems && scalars && !col.has('value')) { col.set('value', cols.length); cols.push('value'); } // (csv.js: items no object, among objects)
  else if (objectItems && scalars) sharedCount.n += scalars; // (csv.js's: the objects' own "value" shared)
  const columns = objectItems ? cols : ['value'];
  const out = [columns.map(csvHeader).join(',')], room = csvRoom(out[0], items.length, columns.length); // (csv.js: refused early, past what the browser holds)
  const cell = new Array(columns.length), seen = new Int32Array(columns.length).fill(-1), last = new Int32Array(columns.length);
  const text = c.text;
  // items of one shape: member p's key is usually the previous item's member
  // p's -- the same key text there gives its column without decoding the key
  const layoutRaw = [], layoutCol = [];
  const columnOf = (k, p) => {
    const ks = c.keyStart[k];
    const recovered = c.keys && c.keys.has(k);
    if (!recovered && ks >= 0 && layoutRaw[p] !== undefined && text.startsWith(layoutRaw[p], ks)) return layoutCol[p];
    const j = col.get(keyOf(c, k) ?? '');
    if (!recovered && ks >= 0) { layoutRaw[p] = text.slice(ks, strEnd(text, ks)); layoutCol[p] = j; }
    return j;
  };
  // (csv.js: a cell is written to read back as its value)
  const scalarCell = (id) => { const t = c.type[id]; return t === NUM ? csvNumber(rawOf(c, id)) : t === TRUE ? 'true' : t === FALSE ? 'false' : t === STR ? csvString(valueOf(c, id)) : ''; };
  for (const el of items) {
    cell.fill('');
    if (c.type[el] === OBJ) {
      let p = 0, filled = 0;
      // (a repeated key's cell: its last member's, as JSON.parse keeps)
      for (let k = c.first[el]; k >= 0; k = c.next[k], p++) {
        // (no object in the sample: the one column is "value" -- an object past it fills it with its member "value", as toCSV)
        const j = objectItems ? columnOf(k, p) : keyOf(c, k) === 'value' ? 0 : undefined;
        if (j === undefined) continue;
        if (seen[j] !== el) { seen[j] = el; filled++; }
        last[j] = k;
      }
      // (written once the last is known: {"a":"=1","a":"=2"} counted both, "2 cells have a ' put first" over the one in the file)
      for (let j = 0; j < columns.length; j++) if (seen[j] === el) { const k = last[j], t = c.type[k]; cell[j] = t === OBJ || t === ARR ? csvCell(nestedJSONC(c, k)) : scalarCell(k); }
      if (objectItems) missingCount.n += columns.length - filled; // (as csv.js counts: each column a row has no key for)
    } else {
      // an item that is no object fills the "value" column ('' for a container)
      const j = objectItems ? col.get('value') : 0;
      if (j !== undefined) { const t = c.type[el]; cell[j] = t === OBJ || t === ARR ? csvCell(nestedJSONC(c, el)) : scalarCell(el); }
      if (objectItems) missingCount.n += columns.length - (j !== undefined ? 1 : 0); // (as csv.js counts)
    }
    out.push(room.line(cell.length === 1 && cell[0] === '' ? 'null' : cell.join(','))); // (csv.js: one column, an empty row)
  }
  return room.text(out);
}
function arrayRowsC(c, items) {
  let n = 1;
  for (const x of items) if (c.type[x] === ARR && c.count[x] > n) n = c.count[x];
  const out = [Array.from({ length: n }, (_, i) => csvHeader(`column ${i + 1}`)).join(',')], room = csvRoom(out[0], items.length, n);
  const cellOf = (x) => { const t = c.type[x]; return t === OBJ || t === ARR ? csvCell(nestedJSONC(c, x)) : t === NUM ? csvNumber(rawOf(c, x)) : t === TRUE ? 'true' : t === FALSE ? 'false' : t === STR ? csvString(valueOf(c, x)) : ''; };
  const cell = new Array(n);
  for (const x of items) {
    cell.fill('');
    let i = 1;
    if (c.type[x] === ARR) { i = 0; for (let k = c.first[x]; k >= 0; k = c.next[k], i++) cell[i] = cellOf(k); }
    else cell[0] = cellOf(x);
    missingCount.n += n - i; // (as csv.js counts)
    out.push(room.line(cell.length === 1 && cell[0] === '' ? 'null' : cell.join(',')));
  }
  return room.text(out);
}
function nestedJSONC(c, id) {
  switch (c.type[id]) {
    case OBJ: { const m = []; for (let k = c.first[id]; k >= 0; k = c.next[k]) m.push(JSON.stringify(keyOf(c, k) ?? '') + ':' + nestedJSONC(c, k)); return '{' + m.join(',') + '}'; }
    case ARR: { const m = []; for (let k = c.first[id]; k >= 0; k = c.next[k]) m.push(nestedJSONC(c, k)); return '[' + m.join(',') + ']'; }
    case STR: return plainLiteral(c.text, c.start[id], c.end[id]) && !(c.vals && c.vals.has(id)) ? rawOf(c, id) : JSON.stringify(valueOf(c, id));
    case NUM: return rawOf(c, id);
    case TRUE: return 'true';
    case FALSE: return 'false';
    default: return 'null';
  }
}
// a string literal JSON.stringify would write back as it is: no escape, no
// lone surrogate (stringify escapes those), no control char
function plainLiteral(text, s, e) {
  for (let i = s + 1; i < e - 1; i++) {
    const code = text.charCodeAt(i);
    if (code === 92 || code < 32 || (code >= 0xd800 && code <= 0xdfff)) return false;
  }
  return true;
}

// the node at id as a plain JS value (tree-query toPlain's answer, without
// the object view): for JSONPath, validation and diff
export function plainC(c, id, exact = false) {
  settle(c);
  switch (c.type[id]) {
    case OBJ: {
      const o = {};
      for (let k = c.first[id]; k >= 0; k = c.next[k]) setMember(o, (c.keyStart[k] < 0 && !(c.keys && c.keys.has(k))) ? '' : (keyOf(c, k) ?? ''), plainC(c, k, exact));
      return o;
    }
    case ARR: { const a = []; for (let k = c.first[id]; k >= 0; k = c.next[k]) a.push(plainC(c, k, exact)); return a; }
    case STR: return valueOf(c, id);
    case NUM: return numberOf(rawOf(c, id), exact); // (exact: tree-query numberOf)
    case TRUE: return true;
    case FALSE: return false;
    default: return null;
  }
}

// YAML of the whole tree (yaml.js jsonToYaml's answer, from the typed
// arrays); a key's YAML form is computed once per distinct key
export function jsonToYamlC(c) {
  settle(c);
  const out = [];
  const keyYaml = new Map();
  const leaf = (id) => {
    switch (c.type[id]) {
      case STR: return yamlString(valueOf(c, id));
      case NUM: return yamlNumber(rawOf(c, id));
      case TRUE: return 'true';
      case FALSE: return 'false';
      case NUL: return 'null';
      case OBJ: return '{}';
      case ARR: return '[]';
      default: throw new Error('the document has errors: fix them before exporting');
    }
  };
  const open = (id) => (c.type[id] === OBJ || c.type[id] === ARR) && c.count[id] > 0;
  const keyOfMember = (k) => {
    const key = (c.keyStart[k] < 0 && !(c.keys && c.keys.has(k))) ? '' : (keyOf(c, k) ?? '');
    let y = keyYaml.get(key);
    if (y === undefined) { y = yamlString(key); keyYaml.set(key, y); }
    return y;
  };
  const block = (id, pad, first) => {
    let lead = first;
    const line = (s) => { out.push(lead + s); lead = pad; };
    if (c.type[id] === OBJ) {
      // (yaml.js jsonToYaml: a repeated key, its last member only)
      // (where the key first comes, its last value: JSON.parse's object)
      const lastOf = new Map(), done = new Set(); for (let k = c.first[id]; k >= 0; k = c.next[k]) lastOf.set(keyOfMember(k), k);
      for (let f = c.first[id]; f >= 0; f = c.next[f]) {
        const y = keyOfMember(f);
        if (done.has(y)) continue;
        done.add(y);
        const k = lastOf.get(y);
        // (yaml.js jsonToYaml: a long key explicit, "? key" then ": value")
        if (y.length > LONG_KEY) { line(`? ${y}\n`); if (open(k)) { line(':\n'); block(k, pad + '  ', pad + '  '); } else line(`: ${leaf(k)}\n`); }
        else if (open(k)) { line(y + ':\n'); block(k, pad + '  ', pad + '  '); }
        else line(`${y}: ${leaf(k)}\n`);
      }
    } else {
      for (let k = c.first[id]; k >= 0; k = c.next[k]) {
        if (open(k)) block(k, pad + '  ', lead + '- ');
        else line(`- ${leaf(k)}\n`);
        lead = pad;
      }
    }
  };
  if (open(0)) block(0, '', '');
  else out.push(leaf(0) + '\n');
  return out.join('');
}

// child ids of a container as an array, for random access; the last few are
// cached, so scrolling one big array does not re-walk its sibling list
const cache = new Map();
// (New: the cache let go too -- it held the last tree, 300 MB, until another came)
export function dropCaches() { cache.clear(); }
export function childIds(c, id) {
  const hit = cache.get(id);
  if (hit && hit.c === c) return hit.ids;
  // (another document's: all of them dropped -- each held its whole tree,
  // 115 MB of a 50 MB document's, until 9 more containers were opened)
  for (const v of cache.values()) { if (v.c !== c) cache.clear(); break; }
  const ids = new Int32Array(c.count[id]);
  for (let k = c.first[id], i = 0; k >= 0; k = c.next[k]) ids[i++] = k;
  cache.set(id, { c, ids });
  if (cache.size > 8) cache.delete(cache.keys().next().value);
  return ids;
}

// The node in parse()'s shape (type, start, end, line, col; size + children
// for containers; value, and raw for numbers), every field computed when read:
// a view costs two slots until used, so a feature that stops early (search's
// result cap, schema's sampling) pays only for the nodes it touches. A node's
// children array is built once per view and holds the same objects after.
class VNode {
  constructor(c, id) { this.c = c; this.id = id; }
  get type() { return NAMES[this.c.type[this.id]]; }
  get start() { return this.c.start[this.id]; }
  get end() { return this.c.end[this.id]; }
  get line() { return lineCol(this.c, this.c.start[this.id]).line; }
  get col() { return lineCol(this.c, this.c.start[this.id]).col; }
  get size() { const t = this.c.type[this.id]; return t === OBJ || t === ARR ? this.c.count[this.id] : undefined; }
  get children() {
    const { c, id } = this;
    const t = c.type[id];
    if (t !== OBJ && t !== ARR) return undefined;
    const ch = [];
    for (let k = c.first[id]; k >= 0; k = c.next[k]) ch.push(t === OBJ ? new Member(c, k) : new VNode(c, k));
    Object.defineProperty(this, 'children', { value: ch });
    return ch;
  }
  get value() {
    const { c, id } = this;
    const t = c.type[id];
    if (t === STR) return valueOf(c, id);
    if (t === NUM) return Number(rawOf(c, id));
    if (t === TRUE) return true;
    if (t === FALSE) return false;
    return t === OBJ || t === ARR || t === ERR ? undefined : null;
  }
  get raw() { const t = this.c.type[this.id]; return t === NUM || t === ERR ? rawOf(this.c, this.id) : undefined; }
}
class Member {
  constructor(c, id) { this.c = c; this.id = id; }
  get key() { return keyOf(this.c, this.id); }
  get keyStart() { return this.c.keyStart[this.id]; }
  get keyEnd() { return this.c.end[this.id]; }
  get node() { const n = new VNode(this.c, this.id); Object.defineProperty(this, 'node', { value: n }); return n; }
}
export const view = (c, id) => (settle(c), new VNode(c, id)); // (its getters read the arrays: settled)

// a view copied out into plain objects, field for field as parse() builds
// them (the tests compare this with parse()'s tree)
export function plainOf(v) {
  const o = { type: v.type, start: v.start, end: v.end, line: v.line, col: v.col };
  if (v.type === 'object') { o.children = v.children.map((m) => ({ key: m.key, keyStart: m.keyStart, keyEnd: m.keyEnd, node: plainOf(m.node) })); o.size = v.size; }
  else if (v.type === 'array') { o.children = v.children.map(plainOf); o.size = v.size; }
  else if (v.type === 'number') { o.raw = v.raw; o.value = v.value; }
  else if (v.type === 'error') o.raw = v.raw;
  else o.value = v.value;
  return o;
}

export function descC(c, id) {
  if (id < 0) return null;
  const t = c.type[id];
  // (a YAML document: positions in its YAML text, c.src; yaml.js yamlDocument)
  const d = c.src ? { type: NAMES[t], start: c.src.start[id], end: c.src.end[id] } : { type: NAMES[t], start: startC(c, id), end: endC(c, id) };
  if (t === OBJ || t === ARR) {
    d.size = c.count[id];
    if (t === OBJ && d.size) {
      const ms = [];
      for (let k = c.first[id]; k >= 0 && ms.length < HINT_SCAN; k = c.next[k]) {
        const kt = c.type[k];
        ms.push({ key: keyOf(c, k) ?? '', type: NAMES[kt], preview: kt === OBJ || kt === ARR ? undefined : descC(c, k).preview });
      }
      const h = pickHint(ms);
      if (h !== undefined) d.hint = h;
    }
  } else if (t === STR) { const v = valueOf(c, id); d.preview = v.length > PREVIEW ? cutText(v, PREVIEW) + '…' : v; d.len = v.length; }
  else if (t === NUM) { const r = rawOf(c, id); d.preview = r.length > PREVIEW ? r.slice(0, PREVIEW) + '…' : r; if (r.length > PREVIEW) d.len = r.length; } // (cut as a string is: a 90-million-digit number drawn whole froze the page for 60 s at 8 GB)
  else d.preview = t === TRUE ? 'true' : t === FALSE ? 'false' : t === ERR ? 'invalid' : 'null';
  return d;
}

// An object's members by key: key -> its position (an array of them for a
// repeated key), for an object past SMALL members looked up a second time (a
// scan per lookup was 52-72 ms on a million keys; the index costs some
// scans' worth once); per tree (an edit makes a new one), a few objects kept
const SMALL = 32, KEYPOS = new WeakMap();
function keyPositions(c, id, build) {
  let per = KEYPOS.get(c);
  if (!per) { per = new Map(); KEYPOS.set(c, per); }
  let m = per.get(id);
  if (m instanceof Map) return m;
  if (!build && !m) { per.set(id, 1); return null; } // (the first lookup: a scan)
  m = new Map();
  const ids = childIds(c, id);
  for (let i = 0; i < ids.length; i++) {
    const k = memberKey(c, ids[i]), a = m.get(k);
    if (a === undefined) m.set(k, i); else if (typeof a === 'number') m.set(k, [a, i]); else a.push(i);
  }
  per.set(id, m);
  if (per.size > 64) per.delete(per.keys().next().value);
  return m;
}
// a tree with a repeated key anywhere (a valid one's warnings, dups; any
// recovered one): only then can a part need an nth
const HAS_DUPS = new WeakMap();
function hasDups(c) {
  let h = HAS_DUPS.get(c);
  // (a recovered tree: its members with no key, '', repeat unreported)
  if (h === undefined) { h = !!(c.dups && c.dups.length) || !!c.errors; HAS_DUPS.set(c, h); }
  return h;
}
// the position of an object's nth member with key (path.js memberAt), or -1
function memberIndex(c, id, key, nth = 0) {
  const m = c.count[id] > SMALL ? keyPositions(c, id, false) : null;
  if (m) { const a = m.get(key); return a === undefined ? -1 : typeof a === 'number' ? (nth ? -1 : a) : nth < a.length ? a[nth] : -1; }
  const ids = childIds(c, id);
  for (let i = 0, n = 0; i < ids.length; i++) if (memberKey(c, ids[i]) === key && n++ === nth) return i;
  return -1;
}
// the part naming an object's member at position i (path.js keyPart); k, the
// member's id when the caller has it (search: no id list of a big object made
// per match -- childIds keeps only the last few)
function keyPartC(c, id, i, k) {
  const key = memberKey(c, k ?? childIds(c, id)[i]);
  let nth = 0;
  if (!hasDups(c)) return { key };
  if (c.count[id] > SMALL) { const a = keyPositions(c, id, true).get(key); if (typeof a !== 'number') nth = placeIn(a, i); }
  else { const ids = childIds(c, id); for (let j = 0; j < i; j++) if (memberKey(c, ids[j]) === key) nth++; }
  return nth > 0 ? { key, nth } : { key };
}

export function resolveC(c, parts) {
  let id = 0;
  for (const p of parts) {
    const t = c.type[id];
    if (p.index !== undefined) {
      if (t !== ARR || p.index >= c.count[id]) return -1;
      id = childIds(c, id)[p.index];
    } else {
      if (t !== OBJ) return -1;
      const i = memberIndex(c, id, p.key, p.nth || 0);
      if (i < 0) return -1;
      id = childIds(c, id)[i];
    }
  }
  return id;
}

export function childrenWindowC(c, parts, from, count) {
  const id = resolveC(c, parts);
  if (id < 0 || (c.type[id] !== OBJ && c.type[id] !== ARR)) return { total: 0, items: [] };
  const total = c.count[id];
  const lo = Math.max(0, from);
  const hi = Math.min(total, lo + Math.max(0, count));
  const ids = childIds(c, id);
  const items = [];
  // (a bare key that recovered to nothing is null: shown as '', as childrenWindow does)
  if (c.type[id] === OBJ) for (let i = lo; i < hi; i++) { const kp = keyPartC(c, id, i); items.push({ index: i, key: kp.key, ...(kp.nth ? { nth: kp.nth } : {}), desc: descC(c, ids[i]) }); }
  else for (let i = lo; i < hi; i++) items.push({ index: i, desc: descC(c, ids[i]) });
  return { total, items };
}

// a link's "a.0.b" in one walk: a dotted number is a key where the walk
// meets an object (locateC per prefix built every ancestor's path: 700 parts took 23 s)
export function heroWalkC(c, parts, dotted) {
  const out = parts.slice();
  let id = 0;
  for (let i = 0; i < out.length; i++) {
    const t = c.type[id];
    if (out[i].index !== undefined && t === OBJ && dotted[i]) out[i] = { key: String(out[i].index) };
    const p = out[i];
    let k;
    if (p.index !== undefined) { if (t !== ARR || p.index >= c.count[id]) break; k = p.index; }
    else { if (t !== OBJ) break; k = p.nth !== undefined ? memberIndex(c, id, p.key, p.nth) : lastIndexC(c, id, p.key); if (k < 0) break; } // (a repeated key: its last, as lastPartsC reads it)
    id = childIds(c, id)[k];
  }
  return out;
}
function lastIndexC(c, id, key) {
  if (c.count[id] > SMALL) { const a = keyPositions(c, id, true).get(key); return a === undefined ? -1 : typeof a === 'number' ? a : a[a.length - 1]; }
  const ids = childIds(c, id); let i = -1;
  for (let j = 0; j < ids.length; j++) if (memberKey(c, ids[j]) === key) i = j;
  return i;
}
export function locateAllC(c, items) { // (locateAll, on the compact tree)
  const at = [];
  return items.map(({ up, parts }) => {
    let id = up < 0 ? 0 : at[up], index = 0;
    for (const p of parts) {
      if (id < 0 || c.type[id] !== (p.index !== undefined ? ARR : OBJ)) { id = -1; break; }
      index = p.index !== undefined ? p.index : memberIndex(c, id, p.key, p.nth || 0);
      id = index < 0 || index >= c.count[id] ? -1 : childIds(c, id)[index];
    }
    at.push(id);
    return id < 0 ? null : { desc: descC(c, id), index };
  });
}
export function locateC(c, parts) {
  const ancestors = [];
  let id = 0;
  let index = 0;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const t = c.type[id];
    let childIndex;
    if (p.index !== undefined) {
      if (t !== ARR || p.index >= c.count[id]) return null;
      childIndex = p.index;
    } else {
      if (t !== OBJ) return null;
      childIndex = memberIndex(c, id, p.key, p.nth || 0);
      if (childIndex < 0) return null;
    }
    ancestors.push({ path: partsKey(parts.slice(0, i)), parts: parts.slice(0, i), index: childIndex, size: c.count[id], type: NAMES[t], desc: descC(c, id) });
    id = childIds(c, id)[childIndex];
    index = childIndex;
  }
  return { desc: descC(c, id), ancestors, index, parts };
}

export function atOffsetC(c, offset) {
  settle(c);
  // (a YAML document: its YAML positions, c.src; the values an alias expands
  // to all have the alias's range, so the walk stops at the alias)
  const S = c.src ? c.src.start : c.start, E = c.src ? c.src.end : c.end, K = c.src ? c.src.key : c.keyStart;
  if (offset < S[0] || offset > E[0]) return null; // (its end too: a caret after a root scalar, or a YAML's last value, is at it)
  let id = 0;
  const parts = [];
  for (;;) {
    const t = c.type[id];
    if (t !== OBJ && t !== ARR) return { parts, desc: descC(c, id) };
    const ids = childIds(c, id);
    const from = t === OBJ ? K : S; // a member starts at its key
    let lo = 0, hi = ids.length - 1, idx = -1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (from[ids[mid]] <= offset) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    // (<=: a caret just after a value is at it, as the editor's own words take it -- after "12" in "count": 12 the bar said $)
    if (idx >= 0 && offset <= E[ids[idx]] && !(c.src && S[ids[idx]] === S[id] && E[ids[idx]] === E[id])) {
      parts.push(t === OBJ ? keyPartC(c, id, idx) : { index: idx });
      id = ids[idx];
      continue;
    }
    return { parts, desc: descC(c, id) };
  }
}

// format() over the compact tree: the same text, byte for byte. A string's
// source literal is copied when it holds no escape and no surrogate (then it is
// exactly what JSON.stringify of its value writes); otherwise it is decoded and
// re-encoded, as format() does.
export const formatC = (c, opts) => formatCompact(c, opts).text;

// formatC's text AND the compact tree of it -- what parseCompact(text) would
// return -- built while writing. The shape does not change (same node ids,
// links, counts, types), so only the offsets, the line starts and the repeated
// keys' positions are new; nothing parses the output back.
const SPECIAL = /[\\\ud800-\udfff]/g;
export function formatCompact(c, opts = {}) {
  settle(c);
  const minify = !!opts.minify;
  const unit = minify ? '' : ' '.repeat(opts.indent ?? 2); // spaces only: nl writes 32s
  const text = String(c.text); // (it reads all of it: a PieceText's flat copy)
  const start = new Uint32Array(c.len);
  const end = new Uint32Array(c.len);
  const keyStart = c.keyStart.slice(0, c.len); // (an edited tree's arrays have room past len)
  let lines = new Uint32Array(1024); // line starts, [0, nLines); doubled when full
  let nLines = 1;
  const w = unit.length;
  // where a string needs re-encoding: every '\' and surrogate in the source,
  // found in one scan; strings are written in source order, so one cursor
  // walks this list instead of each string being cut out and tested
  const special = [];
  SPECIAL.lastIndex = 0;
  for (let m; (m = SPECIAL.exec(text));) special.push(m.index);
  let sc = 0;
  // the output is written as UTF-8 bytes into one growing buffer and decoded
  // once at the end (no string per piece, nothing to join); off counts its
  // UTF-16 units, the offsets the tree holds. Every surrogate it writes is
  // half of a pair (a string holding one is re-encoded by JSON.stringify,
  // which escapes a lone one), so the bytes are valid UTF-8.
  let buf = new Uint8Array(Math.max(1024, text.length + (text.length >> 1)));
  let bp = 0, off = 0;
  const grow = (n) => {
    const b = new Uint8Array(Math.max(bp + n, buf.length * 2));
    b.set(buf.subarray(0, bp)); buf = b;
  };
  const room = (n) => { if (bp + n > buf.length) grow(n); }; // small enough to inline
  // chars [s, e) of src (each 1-3 bytes; a surrogate pair 4)
  const copy = (src, s, e) => {
    room(3 * (e - s));
    let i = s;
    for (; i < e; i++) { // ASCII, the usual case, in a tight loop
      const ch = src.charCodeAt(i);
      if (ch >= 0x80) break;
      buf[bp++] = ch;
    }
    if (i < e) wide(src, i, e);
    off += e - s;
  };
  const wide = (src, s, e) => {
    for (let i = s; i < e; i++) {
      const ch = src.charCodeAt(i);
      if (ch < 0x80) buf[bp++] = ch;
      else if (ch < 0x800) { buf[bp++] = 0xc0 | (ch >> 6); buf[bp++] = 0x80 | (ch & 63); }
      else if (ch >= 0xd800 && ch < 0xdc00 && i + 1 < e) {
        const cp = 0x10000 + ((ch - 0xd800) << 10) + (src.charCodeAt(++i) - 0xdc00);
        buf[bp++] = 0xf0 | (cp >> 18); buf[bp++] = 0x80 | ((cp >> 12) & 63); buf[bp++] = 0x80 | ((cp >> 6) & 63); buf[bp++] = 0x80 | (cp & 63);
      } else { buf[bp++] = 0xe0 | (ch >> 12); buf[bp++] = 0x80 | ((ch >> 6) & 63); buf[bp++] = 0x80 | (ch & 63); }
    }
  };
  const put = (s) => copy(s, 0, s.length);
  const byte = (b) => { room(1); buf[bp++] = b; off++; };
  const nl = (d) => {
    if (minify) return;
    if (nLines === lines.length) { const l = new Uint32Array(nLines * 2); l.set(lines); lines = l; }
    lines[nLines++] = off + 1;
    const n = 1 + w * d;
    room(n); buf[bp++] = 10;
    for (const e = bp + n - 1; bp < e;) buf[bp++] = 32; // a loop: fill() costs more per short run
    off += n;
  };
  const str = (s, e) => {
    while (sc < special.length && special[sc] <= s) sc++;
    if (sc < special.length && special[sc] < e - 1) put(JSON.stringify(strValue(text, s, e)));
    else copy(text, s, e);
  };
  const sep = () => { // ':' or ': ' after a key
    room(2); buf[bp++] = 58; off++;
    if (!minify) { buf[bp++] = 32; off++; }
  };
  walk(0, 0);
  const out2 = new TextDecoder().decode(buf.subarray(0, bp));
  buf = null;
  return {
    text: out2,
    compact: {
      text: out2, len: c.len, type: c.type, first: c.first, next: c.next, count: c.count,
      start, end, keyStart, lineStarts: lines.slice(0, nLines), nodes: c.nodes, depth: c.depth,
      dups: c.dups.map(([, key, v]) => [keyStart[v], key, v]),
    },
  };
  function walk(id, d) {
    const t = c.type[id];
    start[id] = off;
    if (t === OBJ || t === ARR) {
      const n = c.count[id];
      const open = t === OBJ ? 123 : 91, close = t === OBJ ? 125 : 93;
      byte(open);
      if (n) {
        let i = 0;
        for (let k = c.first[id]; k >= 0; k = c.next[k], i++) {
          nl(d + 1);
          if (t === OBJ) { const ks = c.keyStart[k]; keyStart[k] = off; str(ks, strEnd(text, ks)); sep(); }
          walk(k, d + 1);
          if (i < n - 1) byte(44);
        }
        nl(d);
      }
      byte(close);
    } else if (t === STR) str(c.start[id], c.end[id]);
    else if (t === NUM) copy(text, c.start[id], c.end[id]);
    else put(t === TRUE ? 'true' : t === FALSE ? 'false' : 'null');
    end[id] = off;
  }
}

const tableCols = new WeakMap(); // tree -> array id -> its columns
export function tableWindowC(c, parts, from, count) {
  settle(c);
  const id = resolveC(c, parts);
  if (id < 0 || c.type[id] !== ARR) return { columns: [], total: 0, rows: [], isTable: false };
  const ids = childIds(c, id);
  // (the columns: every item's keys, read once per tree and array -- the
  // first 200 items' left out a key only a later item has)
  let per = tableCols.get(c);
  if (!per) { per = new Map(); tableCols.set(c, per); }
  let tc = per.get(id);
  if (!tc) {
    const cols = [], seen = new Set();
    let objCount = 0;
    for (let i = 0; i < ids.length; i++) {
      const el = ids[i];
      if (c.type[el] !== OBJ) continue;
      objCount++;
      for (let k = c.first[el]; k >= 0; k = c.next[k]) { const key = keyOf(c, k) ?? ''; if (!seen.has(key)) { seen.add(key); cols.push(key); } }
    }
    if (objCount && objCount < ids.length && !seen.has('value')) cols.push('value'); // (tree-query's)
    let width = 0; if (!objCount) for (let i = 0; i < ids.length; i++) if (c.type[ids[i]] === ARR && c.count[ids[i]] > width) width = c.count[ids[i]]; // (tree-query's: an array of arrays, a column per position)
    tc = { cols, objCount, mixed: objCount > 0 && objCount < ids.length, width, valueKey: seen.has('value') };
    per.set(id, tc);
  }
  const objCount = tc.objCount, rowsMode = !objCount && tc.width > 0, allColumns = rowsMode ? Array.from({ length: tc.width }, (_, i) => `column ${i + 1}`) : objCount && tc.cols.length ? tc.cols : ['value'];
  // (past the cap the "value" column keeps its place, the last: cut off, the
  // items that are no object were blank again)
  const columns = allColumns.length <= TABLE_MAX_COLS ? allColumns : tc.mixed && allColumns.indexOf('value') >= TABLE_MAX_COLS - 1 ? [...allColumns.slice(0, TABLE_MAX_COLS - 1), 'value'] : allColumns.slice(0, TABLE_MAX_COLS); // ("value" once: an object's own, in the first 999, stays where it is)
  const total = c.count[id];
  const lo = Math.max(0, from), hi = Math.min(total, lo + Math.max(0, count));
  const rows = [];
  // (a row's members looked up once, by key: per column, every key walked
  // again -- one row of 30,000 columns took 38 s, a million, the worker for
  // good)
  for (let i = lo; i < hi; i++) {
    const el = ids[i];
    if (rowsMode) { const kids = c.type[el] === ARR ? childIds(c, el) : null; rows.push(columns.map((_, j) => (kids ? (j < kids.length ? cellText(c, kids[j]) : '') : j === 0 ? cellText(c, el) : ''))); continue; }
    if (c.type[el] !== OBJ || (c.first[el] < 0 && !tc.valueKey)) { rows.push(columns.map((col) => (col === 'value' ? cellText(c, el) : ''))); continue; } // (an empty object: {0} in "value", as tree-query's)
    const at = new Map(); // (a repeated key: its last member, as tree-query's tableCell)
    for (let k = c.first[el]; k >= 0; k = c.next[k]) at.set(keyOf(c, k) ?? '', k);
    rows.push(columns.map((col) => { const k = at.get(col); return k === undefined ? '' : cellText(c, k); }));
  }
  return { columns, columnsTotal: allColumns.length, total, rows, isTable: objCount > 0 || rowsMode, rowsMode };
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
function cellText(c, id) {
  switch (c.type[id]) {
    case STR: return cellString(valueOf(c, id));
    case NUM: return rawOf(c, id);
    case TRUE: return 'true';
    case FALSE: return 'false';
    case OBJ: return `{${c.count[id]}}`;
    case ARR: return `[${c.count[id]}]`;
    case ERR: return '';
    default: return 'null';
  }
}

// tree-query lastParts, on the compact tree
export function lastPartsC(c, parts) {
  if (!hasDups(c)) return parts;
  let id = 0;
  const out = [];
  for (const p of parts) {
    const t = c.type[id];
    if (p.index !== undefined) { if (t !== ARR || p.index >= c.count[id]) return parts; out.push(p); id = childIds(c, id)[p.index]; continue; }
    if (t !== OBJ) return parts;
    let i, nth;
    if (p.nth !== undefined) { i = memberIndex(c, id, p.key, p.nth); nth = p.nth; }
    else if (c.count[id] > SMALL) { const a = keyPositions(c, id, true).get(p.key); if (a === undefined) return parts; if (typeof a === 'number') { i = a; nth = 0; } else { i = a[a.length - 1]; nth = a.length - 1; } }
    else { const ids = childIds(c, id); i = -1; nth = -1; for (let j = 0; j < ids.length; j++) if (memberKey(c, ids[j]) === p.key) { i = j; nth++; } }
    if (i < 0) return parts;
    out.push(nth ? { key: p.key, nth } : { key: p.key });
    id = childIds(c, id)[i];
  }
  return out;
}

// graphModel on a compact tree: the members read off first/next as the walk
// reaches them (a view's children list is every child of a node, made whole)
export function graphModelC(c, parts, maxNodes = 200, sel = null, walk = graphWalk) {
  settle(c);
  const id0 = resolveC(c, parts);
  if (id0 < 0) return { nodes: [], links: [], truncated: false };
  // kids: a cursor over the sibling list (length the count, read in order)
  const kids = (id) => (c.type[id] === OBJ || c.type[id] === ARR ? { length: c.count[id], k: c.first[id] } : null);
  return walk({ sel,
    root: id0, parts, kids,
    child: (id, cur, i) => {
      const k = cur.k; cur.k = c.next[k];
      return c.type[id] === OBJ ? { node: k, part: keyPartC(c, id, i, k), label: memberKey(c, k) ?? '' } : { node: k, part: { index: i }, label: String(i) };
    },
    info: (id) => {
      const v = new VNode(c, id), t = c.type[id];
      return { type: v.type, size: v.size ?? 0, preview: t !== OBJ && t !== ARR ? descOf(v).preview : undefined };
    },
  }, maxNodes);
}
// (a line of YAML that begins with a no-break space, as one copied from a web page, a chat or a word processor does: to YAML it is a
// letter, no indentation -- "a:" over "<nbsp><nbsp>b: 1" is valid, a null and a key "<nbsp><nbsp>b" beside it. A warning, once: the first, and
// how many. Keys and values that begin so at the start of a line only -- in a block text it is its text)
const ODD_SPACE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/, ODD_FIRST = /(?:^|[\r\n])[ \t]*[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/;
export function oddIndentNote(c, src) {
  if (!c.src || !ODD_FIRST.test(src)) return null;
  const { key: K, start: S } = c.src, lineAt = (at) => (at === 0 ? 0 : Math.max(src.lastIndexOf('\n', at - 1), src.lastIndexOf('\r', at - 1)) + 1);
  let n = 0, first = -1, prev = -1;
  for (let id = 0; id < c.len; id++) {
    for (const at of [K ? K[id] : -1, S ? S[id] : -1]) {
      if (!(at >= 0) || at === prev || src.charCodeAt(at) < 160 || !ODD_SPACE.test(src[at])) continue;
      prev = at; // (a map's first key and the map itself stand at one place)
      if (src[at] === '\u3000' && !(K && (K[id] === at || K[id + 1] === at))) continue; // (a value alone, no key: a Japanese or Chinese paragraph begins so, inside the key above it)
      let k = at - 1; while (k >= 0 && (src[k] === ' ' || src[k] === '\t')) k--; if (k >= 0 && src[k] !== '\n' && src[k] !== '\r') continue; // (at its line's start)
      n++; if (first < 0 || at < first) first = at;
    }
  }
  if (first < 0) return null;
  const code = src.charCodeAt(first).toString(16).toUpperCase().padStart(4, '0');
  return { message: `this line begins with ${code === '00A0' ? 'a no-break space (U+00A0)' : `a space of another kind (U+${code})`}, which YAML reads as text, not as indentation: what follows is not inside the key above it${n > 1 ? `, and ${(n - 1).toLocaleString('en-US')} more like it` : ''} — put ordinary spaces in its place`, line: (src.slice(0, first).match(/\r\n?|\n/g) || []).length + 1, col: first - lineAt(first) + 1, offset: first, severity: 'warning' };
}

// A plain YAML key that is a number has that number's text for its name in JSON: 3.10 is "3.1", 01234 "1234", 0x1F
// "31" -- in the tree, the paths, search and every export, unsaid (a value keeps its digits). One warning, at the
// first in the text, with how many. c: the document's tree, its places in the YAML in c.src
const NUM_KEY = /(?:[-+]?(?:0x[\da-f_]+|0o[0-7]+|0b[01_]+|\.inf|\d[\d_]*(?:\.[\d_]*)?(?:e[-+]?\d+)?|\.\d[\d_]*(?:e[-+]?\d+)?)|\.nan)(?=[ \t]*(?:$|[\r\n,}]|:(?:$|[\s,[\]{}])|[ \t]#))/iy, NUM_NAME = /^(?:-?(?:\d+(?:\.\d+)?(?:e[-+]?\d+)?|Infinity)|NaN)$/;
export function numberKeyNote(c, src) {
  const K = c.src && c.src.key; if (!K) return null;
  let n = 0, first = null, prev = -1;
  for (let id = 0; id < c.len; id++) {
    const at = K[id]; if (!(at >= 0) || at === prev) continue; prev = at; // (under "2: *web" every key of the alias's value has its place at the "2", after it: "the key 2 is a number, its name is "80"" was said)
    const f = src.charCodeAt(at); if (!((f >= 48 && f <= 57) || f === 43 || f === 45 || f === 46)) continue; // (a digit, + - .)
    const ks = keyStartC(c, id); if (ks < 0) continue;
    NUM_KEY.lastIndex = at; const m = NUM_KEY.exec(src); if (!m) continue;
    const name = c.text.slice(ks + 1, strEnd(c.text, ks) - 1);
    if (name === m[0] || !NUM_NAME.test(name)) continue;
    n++; if (!first || at < first.offset) first = { offset: at, was: m[0], name };
  }
  if (!first) return null;
  const { was, name, offset } = first, short = was.length > 40 ? was.slice(0, 39) + '…' : was;
  return { message: `the key ${short} is a number in YAML, so its name is "${name.length > 40 ? name.slice(0, 39) + '…' : name}"${n > 1 ? `, and ${(n - 1).toLocaleString('en-US')} more like it` : ''} — in quotes ("${short}") it stays as written`, line: (src.slice(0, offset).match(/\r\n?|\n/g) || []).length + 1, col: offset === 0 ? 1 : offset - Math.max(src.lastIndexOf('\n', offset - 1), src.lastIndexOf('\r', offset - 1)), offset, severity: 'warning' };
}
