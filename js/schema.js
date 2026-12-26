// json.place schema inference: generate a JSON Schema (draft 2020-12) from the
// parsed tree, every node read once: a value at a place in the document --
// a property's, an array's items -- adds to that place's accumulator (its
// types; an object's keys and in how many of its objects each is), and the
// schema is written from the accumulators. Linear in the document (merging
// per-item schemas over again was cubic in its depth: 2.4 KB of nested
// arrays held the worker 15 s). Every member and item is read: a schema from
// a sample (the first 50 items of each array past a million values) rejected
// its own document -- a string at item 1,100,000 of integers -- and reading
// all of a 52 MB document is 1.6 s, less than parsing it. Mixed types become anyOf (integer and number:
// number); required is the keys present in every object at that place; a
// string format only if every string there has it. Pure; reads the tree.
import { detectKind } from './preview.js';

// (past it an array's items, an object's members, not described: a schema
// inferred from 250 nested arrays ran the validator out of stack on the
// document it came from)
const INFER_DEPTH = 128;
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const HALF = /[\ud800-\udfff]/; // (such a key may be left out of properties: not counted)

export function inferDocumentSchema(root, opts = {}) {
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', ...inferSchema(root, opts) };
}

export function inferSchema(node, opts = {}) {
  if (!node) return {};
  const run = opts.run || {};
  const acc = newAcc();
  add(acc, node, run);
  const s = write(acc);
  if (run.deep) s.$comment = (s.$comment ? s.$comment + '; ' : '') + `nested past ${INFER_DEPTH} levels: deeper values are not described`; // (the root's own note kept: a half-surrogate key's)
  return s;
}

// (null at once for a schema sure to be longer than limit written out -- each key, its quotes and "{}": a million
// keys were 5 s of a schema then refused, the next file opened waiting behind it)
const OVER = {};
export function inferWithin(limit, node, whole) {
  const run = { left: limit };
  try { return whole ? inferDocumentSchema(node, { run }) : inferSchema(node, { run }); } catch (err) { if (err === OVER) return null; throw err; }
}

// an accumulator: per type (first seen first), what was seen of it
const newAcc = () => ({ types: new Map() });
function slot(acc, t, make) {
  let x = acc.types.get(t);
  if (!x) { x = make(); acc.types.set(t, x); }
  return x;
}
function add(acc, node, run, depth = 0) {
  if (depth >= INFER_DEPTH && (node.type === 'array' || node.type === 'object')) { run.deep = true; slot(acc, 'other', () => ({})); return; }
  switch (node.type) {
    case 'null': slot(acc, 'null', () => ({})); return;
    case 'boolean': slot(acc, 'boolean', () => ({})); return;
    case 'number': slot(acc, /^-?\d+$/.test(node.raw) ? 'integer' : 'number', () => ({})); return;
    case 'string': {
      // (a place whose strings already differ in format: none to look for -- each
      // string's tests were most of the time on 95 MB)
      const x0 = acc.types.get('string');
      if (x0 && x0.format === undefined) return;
      const f = stringSchema(node.value).format;
      const x = slot(acc, 'string', () => ({ format: f }));
      if (x.format !== f) x.format = undefined;
      return;
    }
    case 'array': {
      const x = slot(acc, 'array', () => ({ items: newAcc() }));
      for (const c of node.children) add(x.items, c, run, depth + 1);
      return;
    }
    case 'object': {
      // (no prototype: a key "__proto__" or "constructor" is a key like any;
      // a repeated key's members are one property, counted once an object)
      const x = slot(acc, 'object', () => ({ n: 0, props: new Map() }));
      x.n++;
      const here = new Set();
      for (const c of node.children) {
        const key = c.key ?? '';
        let p = x.props.get(key);
        if (!p) { p = { acc: newAcc(), count: 0 }; x.props.set(key, p); if (run.left !== undefined && !HALF.test(key) && (run.left -= key.length + 5) < 0) throw OVER; }
        if (!here.has(key)) { here.add(key); p.count++; }
        add(p.acc, c.node, run, depth + 1);
      }
      return;
    }
    default: slot(acc, 'other', () => ({}));
  }
}
function write(acc) {
  const out = [];
  const num = acc.types.has('number');
  for (const [t, x] of acc.types) {
    if (t === 'integer' && num) continue; // (integers among numbers: numbers)
    if (t === 'string') out.push(x.format ? { type: 'string', format: x.format } : { type: 'string' });
    else if (t === 'array') out.push({ type: 'array', items: write(x.items) });
    else if (t === 'object') {
      const properties = Object.create(null);
      const required = [];
      // (a key with half a surrogate pair -- "\ud800" -- under properties is a
      // schema the validator cannot compile, "URI malformed": required only,
      // its value not described, said)
      const lone = [];
      for (const [k, p] of x.props) { if (LONE.test(k)) lone.push(k); else properties[k] = write(p.acc); if (p.count === x.n) required.push(k); }
      const s = { type: 'object', properties };
      if (required.length) s.required = required.sort();
      if (lone.length) s.$comment = `not described (half of a surrogate pair, which the validator cannot compile under properties): ${lone.slice(0, 5).map((k) => JSON.stringify(k)).join(', ')}${lone.length > 5 ? ` and ${lone.length - 5} more` : ''}`;
      out.push(s);
    } else if (t === 'other') out.push({});
    else out.push({ type: t });
  }
  return out.length === 0 ? {} : out.length === 1 ? out[0] : { anyOf: out };
}

// (RFC 5321's dot-atom@domain, ASCII: "é@x.com" and "a..b@x.com" are none; a
// second 60 is a leap second's alone, so none is taken)
const EMAIL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const RFC_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const RFC_DATE_TIME = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])[Tt]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/;
// (the day within its month: 2024-02-30 is no date)
const dayOk = (v) => { const y = +v.slice(0, 4), m = +v.slice(5, 7), d = +v.slice(8, 10); return d <= [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1]; };
// RFC 3986's URI, part by part ("https://ex.com/a{b}" is no URI: a
// format-aware validator failed the very document the schema came from; a
// character check let "a[1]", "a#b#c" and "ex.com:80:90/" by)
const PCT = '%[0-9A-Fa-f]{2}', UNRES = "A-Za-z0-9\\-._~", SUB = "!$&'()*+,;=";
const PCHAR = `(?:[${UNRES}${SUB}:@]|${PCT})`;
const RE_PATH = new RegExp(`^(?:${PCHAR}|/)*$`), RE_QF = new RegExp(`^(?:${PCHAR}|[/?])*$`);
const RE_USER = new RegExp(`^(?:[${UNRES}${SUB}:]|${PCT})*$`), RE_REG = new RegExp(`^(?:[${UNRES}${SUB}]|${PCT})*$`);
const RE_FUTURE = new RegExp(`^[vV][0-9A-Fa-f]+\\.[${UNRES}${SUB}:]+$`);
const V4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/, H16 = /^[0-9A-Fa-f]{1,4}$/;
function ipv6(s) {
  const halves = s.split('::');
  if (halves.length > 2) return false;
  const groups = (h) => (h === '' ? [] : h.split(':'));
  const a = groups(halves[0]), b = halves.length === 2 ? groups(halves[1]) : [];
  const all = [...a, ...b];
  let n = all.length;
  // (a v4 part ends the address: "1.2.3.4::" is none)
  const tail = halves.length === 2 ? b : a;
  if (tail.length && V4.test(tail[tail.length - 1])) { all.pop(); n++; } // (a v4 tail is two groups)
  if (!all.every((g) => H16.test(g))) return false;
  return halves.length === 2 ? n <= 7 : n === 8;
}
export function validUri(v) {
  const m = /^[A-Za-z][A-Za-z0-9+.-]*:([^#?]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(v);
  if (!m) return false;
  let [, hier, query, frag] = m;
  if (query != null && !RE_QF.test(query)) return false;
  if (frag != null && !RE_QF.test(frag)) return false;
  if (hier.startsWith('//')) {
    const slash = hier.indexOf('/', 2);
    const auth = slash < 0 ? hier.slice(2) : hier.slice(2, slash);
    hier = slash < 0 ? '' : hier.slice(slash);
    const at = auth.lastIndexOf('@');
    if (at >= 0 && !RE_USER.test(auth.slice(0, at))) return false;
    let hp = at >= 0 ? auth.slice(at + 1) : auth, port = '';
    if (hp.startsWith('[')) {
      const close = hp.indexOf(']');
      if (close < 0) return false;
      const lit = hp.slice(1, close), rest = hp.slice(close + 1);
      if (!(ipv6(lit) || RE_FUTURE.test(lit))) return false;
      if (rest && !/^:\d*$/.test(rest)) return false;
    } else {
      const c = hp.lastIndexOf(':');
      if (c >= 0) { port = hp.slice(c + 1); hp = hp.slice(0, c); }
      if (!/^\d*$/.test(port) || !RE_REG.test(hp)) return false;
    }
  }
  return RE_PATH.test(hier);
}
function stringSchema(v) {
  const s = { type: 'string' };
  // (a format the schema will be held to, so only as its RFC says: the
  // hint's looser reading -- trimmed, a date-time with no offset -- made a
  // schema that failed the very document it came from)
  if (RFC_DATE.test(v) && dayOk(v)) s.format = 'date';
  else if (RFC_DATE_TIME.test(v) && dayOk(v)) s.format = 'date-time';
  else if (detectKind(v).kind === 'url' && validUri(v)) s.format = 'uri'; // (a URI is ASCII: http://é.com is an IRI)
  else if (v.length <= 254 && EMAIL.test(v) && v.indexOf('@') <= 64 && v.slice(v.indexOf('@') + 1).split('.').every((l) => l.length <= 63)) s.format = 'email'; // (RFC 5321's lengths: a local part 64, a label 63, the whole 254)
  else if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) s.format = 'uuid';
  return s;
}

// Merge a list of schemas into one (written schemas; inference itself
// accumulates, above): identical types collapse; differing types become anyOf. Objects merge properties (required = intersection); arrays
// merge items.
export function mergeSchemas(schemas) {
  // (an anyOf's members merge as the others do: one already merged is no
  // final answer -- [[1, "a"], [2.5]] has items number or string)
  const list = schemas.filter(Boolean).flatMap((s) => (s.anyOf && !s.type ? s.anyOf : [s]));
  if (!list.length) return {};
  if (list.length === 1) return list[0];
  const byType = new Map();
  for (const s of list) {
    const t = s.type || 'other';
    if (!byType.has(t)) byType.set(t, []);
    byType.get(t).push(s);
  }
  // (integers among numbers: numbers)
  if (byType.has('integer') && byType.has('number')) { byType.get('number').push(...byType.get('integer')); byType.delete('integer'); }
  const merged = [];
  for (const [t, group] of byType) {
    if (t === 'object') merged.push(mergeObjects(group));
    else if (t === 'array') merged.push({ type: 'array', items: mergeSchemas(group.map((g) => g.items)) });
    else if (t === 'string') merged.push(group.every((g) => g.format === group[0].format) ? group[0] : { type: 'string' }); // (a format only if every one has it)
    else if (t === 'number') merged.push({ type: 'number' });
    else merged.push(group[0]);
  }
  const uniq = dedupe(merged);
  return uniq.length === 1 ? uniq[0] : { anyOf: uniq };
}

function mergeObjects(group) {
  const props = Object.create(null);
  const counts = Object.create(null);
  for (const o of group) {
    // (a key counts where it is required: one merged already has optional ones)
    const req = new Set(o.required || []);
    for (const [k, v] of Object.entries(o.properties || {})) {
      props[k] = mergeSchemas([props[k], v].filter(Boolean));
      if (req.has(k)) counts[k] = (counts[k] || 0) + 1;
    }
  }
  const required = Object.keys(counts).filter((k) => counts[k] === group.length).sort();
  const s = { type: 'object', properties: props };
  if (required.length) s.required = required;
  return s;
}

function dedupe(schemas) {
  const seen = new Set();
  const out = [];
  for (const s of schemas) {
    const key = JSON.stringify(s);
    if (!seen.has(key)) { seen.add(key); out.push(s); }
  }
  return out;
}

// How many times one value can be checked: the subschemas applied in place
// (allOf/anyOf/oneOf/not/if/then/else/dependentSchemas, and $ref/$dynamicRef to
// what they point at -- by pointer, $anchor or $id), multiplied out, the most
// of any subschema; capped past the limit. A chain of definitions each
// referring twice to the next checks a value 2^30 times; properties and items
// descend into other values and multiply nothing (a k8s schema of 600
// definitions was flagged, and ran apart at 158% of the time)
export const REF_FANOUT = 100000;
const IN_PLACE = new Set(['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'dependentSchemas']);
export function refFanOut(s) {
  if (s == null || typeof s !== 'object') return 0;
  const anchors = new Map(), ids = new Map(), all = [];
  // ($id resolved against the root's: "root.json#/$defs/d1" under $id "https://x/root.json" was not found)
  const rootId = typeof s.$id === 'string' ? s.$id : null;
  const abs = (u) => { try { return rootId ? new URL(u, rootId).href.replace(/#$/, '') : u; } catch { return u; } };
  const walk = (v) => { if (v == null || typeof v !== 'object') return; all.push(v); if (!Array.isArray(v)) { if (typeof v.$anchor === 'string') anchors.set(v.$anchor, v); if (typeof v.$dynamicAnchor === 'string') anchors.set(v.$dynamicAnchor, v); if (typeof v.$id === 'string') { ids.set(v.$id.replace(/#$/, ''), v); ids.set(abs(v.$id), v); } } for (const x of Object.values(v)) walk(x); };
  try { walk(s); } catch { return REF_FANOUT + 1; } // (nested past the stack: no telling)
  const pointer = (base, frag) => { let v = base; for (const seg of frag.split('/').slice(1)) { let k = seg; try { k = decodeURIComponent(seg); } catch { /* as written */ } k = k.replace(/~1/g, '/').replace(/~0/g, '~'); if (v == null || typeof v !== 'object' || !Object.hasOwn(v, k)) return undefined; v = v[k]; } return v; };
  const target = (ref) => {
    if (typeof ref !== 'string') return undefined;
    const h = ref.indexOf('#'), b = h < 0 ? ref : ref.slice(0, h), frag = h < 0 ? '' : ref.slice(h + 1);
    const base = b === '' ? s : ids.get(b) ?? ids.get(abs(b));
    if (base === undefined) return undefined;
    return frag === '' ? base : frag[0] === '/' ? pointer(base, frag) : anchors.get(frag);
  };
  // Two counts a schema node: here, the schema nodes checking one value
  // there (it and what applies in place: allOf, $ref, ...); deep, the most
  // any one value under it is checked -- here, or the in-place ones' deep
  // summed, or one child's subschemas' deep summed. A chain of single refs
  // stays 1-2 however long (added up a level at a time, 20,000 cyclic
  // definitions flagged); two subschemas a level double it
  // (a cycle -- a schema's own value checked again under it -- read as the
  // pass before read it; passes until nothing changes: a recursion that
  // doubles a level doubles a pass, one that does not settles in two. Deeper
  // than DEEP refs read so too: a 20,000-long chain ran out of stack, and
  // that was flagged)
  let memo = new Map(), prev = new Map(), depth = 0;
  const open = new Set(), DEEP = 300, NAMES_MAX = 4096; // (in calls: 1500 ran out of a worker's stack first, and that was flagged)
  const CAP = REF_FANOUT + 1, cap = (n) => Math.min(n, CAP);
  // A node's counts: here; an object member's, by name -- {names, rest}, a
  // name not listed the rest's -- and an array item's. In-place ones add up
  // by name: allOf of a parent with "children" and a child with "extra" is
  // no doubling (summed whole, every inheritance schema was flagged), allOf
  // of two refs to one schema is
  const ZERO = { here: 0, names: null, rest: 0, arr: 0, deep: 0 };
  const ONE = { here: 1, names: null, rest: 1, arr: 1, deep: 1 };
  const deepOf = (n) => { let m = Math.max(n.here, n.rest, n.arr); if (n.names) for (const c of n.names.values()) if (c > m) m = c; return cap(m); };
  const node = (v) => {
    if (v == null || typeof v !== 'object') return ZERO;
    if (memo.has(v)) return memo.get(v);
    if (open.has(v) || depth > DEEP) return prev.get(v) || ONE;
    open.add(v); depth++;
    // (the sum by name kept in one map this node owns, with an offset added
    // to every name in it: a new map a sibling -- allOf of 500 with 200 names
    // each -- took 19 s and 200 MB. A name not in it: the rest's. Past
    // NAMES_MAX names, every name read as the most of them)
    let here = 1, M = null, owned = false, off = 0, rest = 0, arr = 0, flat = false, top = 0, seen = null; // (flat: top, the most of any name listed -- seen -- and rest, one not)
    const plus = (n2, r2, a2) => {
      // (a sibling after the collapse: its names on what they had -- the most, if listed before; the rest's, if not -- each sibling's most added up made 100 x 100 names 100001 for 2557)
      if (n2 && flat) { let t2 = top + r2; for (const [k, x] of n2) { const b = seen.has(k) ? top : rest; if (b + x > t2) t2 = b + x; seen.add(k); } top = cap(t2); rest = cap(rest + r2); arr = cap(arr + a2); return; }
      if (n2) {
        if (!M && rest === 0 && off === 0) { M = n2; owned = false; off = -r2; } // (the first taken as it is, shared: its names are n2's, not n2's plus r2)
        else {
          if (!owned) { const c = new Map(); if (M) for (const [k, x] of M) c.set(k, x); M = c; owned = true; }
          for (const [k, x] of n2) M.set(k, (M.has(k) ? M.get(k) : rest - off) + x - r2);
          if (M.size > NAMES_MAX) { let m = -Infinity; for (const x of M.values()) if (x > m) m = x; top = cap(m + off + r2); seen = new Set(M.keys()); M = null; flat = true; rest = cap(rest + r2); arr = cap(arr + a2); return; }
        }
      }
      if (M) off += r2;
      if (flat) top = cap(top + r2);
      rest = cap(rest + r2); arr = cap(arr + a2);
    };
    const namesOut = () => { if (!M) return null; if (off === 0) return M; const o = new Map(); for (const [k, x] of M) o.set(k, cap(x + off)); return o; };
    const add = (x) => { const n = node(x); here = cap(here + n.here); plus(n.names, n.rest, n.arr); };
    if (Array.isArray(v)) for (const x of v) add(x);
    else {
      for (const [k, x] of Object.entries(v)) {
        if (k === '$ref' || k === '$dynamicRef') add(target(x));
        else if (k === 'dependentSchemas' && x && typeof x === 'object') for (const y of Object.values(x)) add(y);
        else if (IN_PLACE.has(k)) add(x);
        if (here >= CAP) break;
      }
      // (one child value's: its property's and the patterns its name matches
      // -- properties and patternProperties both to the next, 30 deep,
      // checked a value 2^30 times; any other member, every pattern and
      // additionalProperties; unevaluated* and propertyNames, every member.
      // An array's item apart: a value is one or the other)
      if (here < CAP) {
        const dp = (x) => node(x).deep;
        const ent = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.entries(x) : []);
        // (no pattern run here: "^(a+)+$" on a property name held the page 4 s.
        // A plain prefix -- "^x-" -- read as one; any other counted for every name)
        const pats = ent(v.patternProperties).map(([p, s]) => [/^\^[\w\-@/:~]+$/.test(p) ? p.slice(1) : null, dp(s)] /* (no ".": unescaped it is any character) */);
        const every = dp(v.unevaluatedProperties) + dp(v.propertyNames);
        let own = null;
        for (const [name, s] of ent(v.properties)) { let k = dp(s) + every; for (const [pre, pc] of pats) if (pre === null || name.startsWith(pre)) k += pc; (own ??= new Map()).set(name, k); }
        let r = dp(v.additionalProperties) + every; for (const [, pc] of pats) r += pc;
        let item = 0; for (const x of [...(Array.isArray(v.prefixItems) ? v.prefixItems : []), ...(Array.isArray(v.items) ? v.items : [])]) item = Math.max(item, dp(x));
        const a2 = item + dp(Array.isArray(v.items) ? null : v.items) + dp(v.additionalItems) + dp(v.contains) + dp(v.unevaluatedItems);
        plus(own, r, a2);
      }
    }
    open.delete(v); depth--;
    const res = { here, names: namesOut(), rest: flat ? Math.max(rest, top) : rest, arr, deep: 0 };
    res.deep = deepOf(res);
    memo.set(v, res);
    return res;
  };
  const cost = (v) => node(v).deep;
  let max = 0;
  try {
    for (let pass = 0; pass < 24; pass++) {
      max = 0; memo = new Map(); open.clear(); depth = 0;
      for (const v of all) { if (!Array.isArray(v)) max = Math.max(max, cost(v)); if (max > REF_FANOUT) return max; }
      let same = memo.size === prev.size;
      if (same) for (const [k, r] of memo) { const q = prev.get(k); if (!q || q.here !== r.here || q.deep !== r.deep || q.rest !== r.rest || q.arr !== r.arr) { same = false; break; } }
      if (same) break;
      prev = memo;
    }
  } catch { return REF_FANOUT + 1; }
  return max;
}
