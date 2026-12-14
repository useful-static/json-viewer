// json.place schema inference: generate a JSON Schema (draft 2020-12) from the
// parsed tree, every node read once: a value at a place in the document --
// a property's, an array's items -- adds to that place's accumulator (its
// types; an object's keys and in how many of its objects each is), and the
// schema is written from the accumulators. Linear in the document (merging
// per-item schemas over again was cubic in its depth: 2.4 KB of nested
// arrays held the worker 15 s). Every member and item is read up to
// NODE_BUDGET nodes; past it an array's first SAMPLE items, the schema then
// saying so ($comment). Mixed types become anyOf (integer and number:
// number); required is the keys present in every object at that place; a
// string format only if every string there has it. Pure; reads the tree.
import { detectKind } from './preview.js';

const SAMPLE = 50;
const NODE_BUDGET = 1000000;

export function inferDocumentSchema(root, opts = {}) {
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', ...inferSchema(root, opts) };
}

export function inferSchema(node, opts = {}) {
  if (!node) return {};
  const run = { left: opts.budget ?? NODE_BUDGET, sample: opts.sample ?? SAMPLE, sampled: false };
  const acc = newAcc();
  add(acc, node, run);
  const s = write(acc);
  if (run.sampled) s.$comment = `inferred from a sample: past ${(opts.budget ?? NODE_BUDGET).toLocaleString('en')} values, the first ${run.sample} items of each array`;
  return s;
}

// an accumulator: per type (first seen first), what was seen of it
const newAcc = () => ({ types: new Map() });
function slot(acc, t, make) {
  let x = acc.types.get(t);
  if (!x) { x = make(); acc.types.set(t, x); }
  return x;
}
function add(acc, node, run) {
  run.left--;
  switch (node.type) {
    case 'null': slot(acc, 'null', () => ({})); return;
    case 'boolean': slot(acc, 'boolean', () => ({})); return;
    case 'number': slot(acc, /^-?\d+$/.test(node.raw) ? 'integer' : 'number', () => ({})); return;
    case 'string': {
      const f = stringSchema(node.value).format;
      const x = slot(acc, 'string', () => ({ format: f }));
      if (x.format !== f) x.format = undefined;
      return;
    }
    case 'array': {
      const x = slot(acc, 'array', () => ({ items: newAcc() }));
      let k = 0;
      for (const c of node.children) {
        if (run.left <= 0 && k >= run.sample) { run.sampled = true; break; }
        add(x.items, c, run); k++;
      }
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
        if (!p) { p = { acc: newAcc(), count: 0 }; x.props.set(key, p); }
        if (!here.has(key)) { here.add(key); p.count++; }
        add(p.acc, c.node, run);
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
      for (const [k, p] of x.props) { properties[k] = write(p.acc); if (p.count === x.n) required.push(k); }
      const s = { type: 'object', properties };
      if (required.length) s.required = required.sort();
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
// RFC 3986's characters: unreserved, reserved, %XX, and [ ] only around an
// IP literal ("https://ex.com/a{b}" is no URI: a format-aware validator
// failed the very document the schema came from)
const URI = /^[A-Za-z][A-Za-z0-9+.-]*:(?:[A-Za-z0-9\-._~:/?#@!$&'()*+,;=]|%[0-9A-Fa-f]{2}|\[[0-9A-Fa-f:.vV]+\])*$/;
function stringSchema(v) {
  const s = { type: 'string' };
  // (a format the schema will be held to, so only as its RFC says: the
  // hint's looser reading -- trimmed, a date-time with no offset -- made a
  // schema that failed the very document it came from)
  if (RFC_DATE.test(v) && dayOk(v)) s.format = 'date';
  else if (RFC_DATE_TIME.test(v) && dayOk(v)) s.format = 'date-time';
  else if (detectKind(v).kind === 'url' && URI.test(v)) s.format = 'uri'; // (a URI is ASCII: http://é.com is an IRI)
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