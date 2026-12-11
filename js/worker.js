// json.place worker: the parsed tree STAYS here. The main thread receives only
// small descriptors — a window of children, a path's location, the node at an
// offset — never a clone of the whole tree. Parse, search, format, share and
// the M2 insight queries (schema, census, table, csv, validate) run off-main.
import { parse } from './json-parse.js';
import { searchTree } from './fuzzy.js';
import { format, formatParsed } from './format.js';
import { encodeShare, decodeShare } from './share.js';
import { descOf, childrenWindow, locate, atOffset, toPlain, tableWindow, graphModel } from './tree-query.js';
import { resolvePath } from './path.js';
import { inferSchema, inferDocumentSchema } from './schema.js';
import { relatedValues } from './census.js';
import { toCSV } from './csv.js';
import { detectKind } from './preview.js';
import { jsonPath } from './jsonpath.js';
import { diff } from './diff.js';
import { MAX_TEXT, tooLarge } from './limits.js';

let root = null;
let text = '';

function parseResult(t) {
  const res = parse(t);
  root = res.root; text = t;
  return { ok: res.ok, errors: res.errors, stats: res.stats, root: descOf(res.root) };
}

function primitiveValue(node) {
  if (!node) return null;
  switch (node.type) {
    case 'string': return node.value;
    case 'number': return node.raw;
    case 'boolean': return node.value;
    default: return null;
  }
}

async function validate(schemaText) {
  const Ajv = (await import('../vendor/ajv2020.mjs')).default;
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validateFn = ajv.compile(JSON.parse(schemaText));
  const valid = validateFn(toPlain(root));
  return { valid, errors: validateFn.errors || [] };
}

self.onmessage = async (e) => {
  const { id, cmd } = e.data;
  try {
    if (cmd === 'parse') {
      if (e.data.text.length > MAX_TEXT) { self.postMessage({ id, error: tooLarge(e.data.text.length) }); return; }
      self.postMessage({ id, ...parseResult(e.data.text) });
    } else if (cmd === 'edit') {
      // the editor's changes against the text held here: applied back to front
      // (positions are in the base text), then parsed. A base or result length
      // that does not match means the two copies differ: 'stale', and the
      // caller sends the whole text instead.
      const { base, len, changes } = e.data;
      if (len > MAX_TEXT) { self.postMessage({ id, error: tooLarge(len) }); return; }
      if (text.length !== base) { self.postMessage({ id, stale: true }); return; }
      let t = text;
      for (let i = changes.length - 1; i >= 0; i--) {
        const [from, to, ins] = changes[i];
        t = t.slice(0, from) + ins + t.slice(to);
      }
      if (t.length !== len) { self.postMessage({ id, stale: true }); return; }
      self.postMessage({ id, ...parseResult(t) });
    } else if (cmd === 'parseShare') {
      const t = await decodeShare(e.data.payload);
      if (t.length > MAX_TEXT) { self.postMessage({ id, error: tooLarge(t.length) }); return; }
      self.postMessage({ id, text: t, ...parseResult(t) });
    } else if (cmd === 'children') {
      self.postMessage({ id, ...childrenWindow(root, e.data.parts, e.data.from, e.data.count) });
    } else if (cmd === 'locate') {
      self.postMessage({ id, loc: locate(root, e.data.parts) });
    } else if (cmd === 'atOffset') {
      self.postMessage({ id, hit: atOffset(root, e.data.offset) });
    } else if (cmd === 'search') {
      const matches = root ? searchTree(root, e.data.query, { cap: e.data.cap ?? 500 }) : [];
      self.postMessage({ id, matches: matches.map((m) => ({ parts: m.path, kind: m.kind, score: m.score, preview: m.preview })) });
    } else if (cmd === 'format') {
      if (!root) { self.postMessage({ id, error: 'no document' }); return; }
      // the formatted tree comes from the formatter itself (no re-parse of
      // its output); a tree it declines (an error node) is re-parsed instead
      const opts = { minify: !!e.data.minify, indent: e.data.indent ?? 2 };
      const fp = formatParsed(root, opts);
      if (!fp) { const out = format(root, opts); self.postMessage({ id, text: out, ...parseResult(out) }); return; }
      root = fp.root; text = fp.text;
      self.postMessage({ id, text: fp.text, ok: fp.ok, errors: fp.errors, stats: fp.stats, root: descOf(fp.root) });
    } else if (cmd === 'share') {
      self.postMessage({ id, payload: await encodeShare(text) });
    } else if (cmd === 'inspect') {
      const node = resolvePath(root, e.data.parts);
      const value = primitiveValue(node);
      self.postMessage({ id, desc: descOf(node), value, preview: detectKind(value) });
    } else if (cmd === 'schema') {
      const node = resolvePath(root, e.data.parts);
      self.postMessage({ id, schema: e.data.parts.length ? inferSchema(node) : inferDocumentSchema(root) });
    } else if (cmd === 'census') {
      self.postMessage({ id, census: relatedValues(root, e.data.parts) });
    } else if (cmd === 'csv') {
      self.postMessage({ id, text: toCSV(resolvePath(root, e.data.parts)) });
    } else if (cmd === 'table') {
      self.postMessage({ id, ...tableWindow(root, e.data.parts, e.data.from, e.data.count) });
    } else if (cmd === 'validate') {
      self.postMessage({ id, ...(await validate(e.data.schemaText)) });
    } else if (cmd === 'repair') {
      const { jsonrepair } = await import('../vendor/jsonrepair.mjs');
      const out = jsonrepair(text);
      self.postMessage({ id, text: out, ...parseResult(out) });
    } else if (cmd === 'jsonpath') {
      const matches = jsonPath(toPlain(root), e.data.expr);
      self.postMessage({ id, matches: matches.slice(0, 1000), total: matches.length });
    } else if (cmd === 'diff') {
      const other = parse(e.data.otherText);
      self.postMessage({ id, changes: diff(toPlain(root), toPlain(other.root)), otherOk: other.ok });
    } else if (cmd === 'graph') {
      self.postMessage({ id, ...graphModel(root, e.data.parts, e.data.maxNodes ?? 200) });
    } else {
      self.postMessage({ id, error: `unknown command ${cmd}` });
    }
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};