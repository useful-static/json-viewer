// json.place schema inference: generate a JSON Schema (draft 2020-12) from the
// parsed tree. Arrays are sampled (default 50 items) so inference stays
// bounded on a large document; an object's members are all read (each is a
// property: a sample would drop some). Mixed types become anyOf (integer and
// number: number), and required is the keys present in every sampled item.
// Pure; operates on the parsed tree.
import { detectKind } from './preview.js';

const SAMPLE = 50;

export function inferDocumentSchema(root, opts = {}) {
  return { $schema: 'https://json-schema.org/draft/2020-12/schema', ...inferSchema(root, opts) };
}

export function inferSchema(node, opts = {}) {
  const sample = opts.sample ?? SAMPLE;
  if (!node) return {};
  switch (node.type) {
    case 'null': return { type: 'null' };
    case 'boolean': return { type: 'boolean' };
    case 'number': return { type: /^-?\d+$/.test(node.raw) ? 'integer' : 'number' };
    case 'string': return stringSchema(node.value);
    case 'array': {
      const items = node.children.slice(0, sample).map((c) => inferSchema(c, opts));
      return { type: 'array', items: mergeSchemas(items) };
    }
    case 'object': {
      // (no prototype: a key "__proto__" or "constructor" is a key like any;
      // a repeated key's members merge into its one property)
      const props = Object.create(null);
      for (const c of node.children) {
        const key = c.key ?? '';
        props[key] = mergeSchemas([props[key], inferSchema(c.node, opts)].filter(Boolean));
      }
      // (one object: each of its keys is in it)
      const required = Object.keys(props).sort();
      const s = { type: 'object', properties: props };
      if (required.length) s.required = required;
      return s;
    }
    default: return {};
  }
}

function stringSchema(v) {
  const s = { type: 'string' };
  const k = detectKind(v);
  if (k.kind === 'date') s.format = v.length === 10 ? 'date' : 'date-time';
  else if (k.kind === 'url') s.format = 'uri';
  else if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) s.format = 'email';
  else if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) s.format = 'uuid';
  return s;
}

// Merge a list of schemas into one: identical types collapse; differing types
// become anyOf. Objects merge properties (required = intersection); arrays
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
    for (const [k, v] of Object.entries(o.properties || {})) {
      props[k] = mergeSchemas([props[k], v].filter(Boolean));
      counts[k] = (counts[k] || 0) + 1;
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