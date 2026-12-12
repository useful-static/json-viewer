// json.place worker: the parsed tree STAYS here. The main thread receives only
// small descriptors — a window of children, a path's location, the node at an
// offset — never a clone of the whole tree. Parse, search, format, share and
// the M2 insight queries (schema, census, table, csv, validate) run off-main.
import { parse } from './json-parse.js';
import { searchTree } from './fuzzy.js';
import { format, formatParsed } from './format.js';
import { encodeShare, decodeShare } from './share.js';
import { descOf, childrenWindow, locate, atOffset, toPlain, tableWindow, graphModel } from './tree-query.js';
import { resolvePath, pointerParts } from './path.js';
import { inferSchema, inferDocumentSchema } from './schema.js';
import { relatedValues } from './census.js';
import { toCSV } from './csv.js';
import { detectKind } from './preview.js';
import { jsonPath } from './jsonpath.js';
import { diff, diffPreview } from './diff.js';
import { MAX_TEXT, tooLarge } from './limits.js';
import { parseCompact, parseLoose, editCompact, lineCol, BAIL, INVALID } from './json-compact.js';
import { view, descC, resolveC, childrenWindowC, locateC, atOffsetC, tableWindowC, searchC, csvC, jsonToYamlC, plainC } from './compact-query.js';
import { commonEnds } from './common-ends.js';
import { PieceText, flatText } from './piece-text.js';
import { loadWasm, parseFast, utf8Text, wasmParse, formatFast, wasmFormat } from './wasm-parse.js';
import { loadYaml, yamlDocument, yamlEdit, yamlSplit, yamlLocate, pieceJob, yamlJoin, formatYaml, jsonToYaml, isYamlName, looksLikeYaml } from './yaml.js';
import { csvToJson } from './csv-import.js';

// the WebAssembly parser (wasm/parse.wasm, built at deploy): a whole-text
// parse waits for it to compile (a few ms); without it the JS parser runs
const wasmReady = loadWasm(new URL('../wasm/parse.wasm', import.meta.url));

// A valid document is held as the compact tree (typed arrays: ~13% of the
// object tree's memory, parsed ~5x faster); a document with syntax errors as
// the compact tree of parse()'s recovery (parseLoose: its errors, ok, and the
// values recovered from bad text). Only an empty document has no tree. R() is
// the object-shaped root either way -- for the compact tree a fresh lazy view
// per request, so nothing rebuilds the object tree for good.
let compact = null;
let root = null;
// the document's text: a string, or after edits a PieceText (piece-text.js),
// which the small queries (a window of children, a location, the node at an
// offset, a table window) read as is; the rest take flat() first
let text = '';
const MAX_PIECES = 256; // past this an edited text is flattened (its lookups stay short)
function flat() {
  if (typeof text !== 'string') { text = text.toString(); if (compact) compact.text = text; }
  return text;
}
const R = () => (compact ? (flat(), view(compact, 0)) : root);
// the document as a plain JS value (a compact tree: built straight from its arrays)
const plainDoc = () => (compact ? (flat(), plainC(compact, 0)) : toPlain(root));
// { all: true }: the caller reads the whole value (schema, CSV), not a few of its chars
const resolve = (parts, { all = false } = {}) => {
  if (!compact) return resolvePath(root, parts);
  if (all) flat();
  const nid = resolveC(compact, parts);
  return nid < 0 ? null : view(compact, nid);
};

// hold a compact tree; what the main thread is told of it
// (a tree from parseLoose carries its own errors and ok)
function takeCompact(c) {
  compact = c; root = null; text = c.text;
  const errors = c.errors || c.dups.map(([ks, key]) => ({ message: `duplicate key "${key}"`, ...lineCol(c, ks), offset: ks, severity: 'warning' }));
  return { kind: 'json', ok: c.ok ?? true, errors, stats: { nodes: c.nodes, bytes: c.text.length, depth: c.depth }, root: descC(c, 0) };
}

// a URL's bytes, at most MAX_TEXT of them: a known length is checked before
// the read, an unknown one bounds a streamed read
async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const cl = res.headers.get('Content-Length');
  if (cl && Number(cl) > MAX_TEXT) throw new Error(tooLarge(Number(cl)));
  if (cl || !res.body) {
    const b = new Uint8Array(await res.arrayBuffer());
    if (b.length > MAX_TEXT) throw new Error(tooLarge(b.length));
    return b;
  }
  const reader = res.body.getReader();
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_TEXT) { reader.cancel(); throw new Error(tooLarge(total)); }
    chunks.push(value);
  }
  const buf = new Uint8Array(total); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return buf;
}

// { invalid: true }: the text is known not to parse (editCompact said so),
// so the compact attempt -- up to its syntax error -- is skipped;
// { utf8 }: the text's own UTF-8 bytes (a load read them), for the parser
function parseResult(t, { invalid = false, utf8 = null } = {}) {
  ysrc = null; ylast = null; // (a JSON document)
  text = t = flatText(t);
  if (!invalid) {
    try {
      return takeCompact(parseFast(t, utf8));
    } catch (err) {
      if (err !== BAIL) throw err;
    }
  }
  // syntax errors: parse()'s recovery, still as typed arrays
  const loose = parseLoose(t);
  if (loose) return takeCompact(loose);
  const res = parse(t); // an empty document: no tree at all
  compact = null; root = res.root;
  return { kind: 'json', ok: res.ok, errors: res.errors, stats: res.stats, root: descOf(res.root) };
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

// A YAML document stays YAML: ysrc is its text -- what the page shows, edits,
// saves and shares -- and the JSON it converts to (yaml.js yamlDocument) is
// the compact tree every query reads, with each node's place in the YAML
// (compact.src: the positions the page is told). Its errors are YAML's, at
// YAML positions; the JSON is always valid. null: a JSON document.
let ysrc = null;
// (the last conversion of ysrc: yamlEdit converts an edit from it)
let ylast = null;
// A large YAML document converts in pieces side by side: this worker converts
// the text around the split and one piece, helper workers (one fewer than the
// cores, at most 4: js/yaml-piece-worker.js) the others, and yamlJoin puts
// them together -- exactly the whole conversion's answer, or null and the
// whole text is converted here. The yaml library converts ~1 MB/s; 4 pieces
// side by side take ~30% of one conversion's time.
const PIECES_MIN = 1048576;
const HELPERS = Math.max(0, Math.min(4, ((self.navigator && self.navigator.hardwareConcurrency) || 2) - 1));
let helpers = null, helpersReady = null, pieceSeq = 0;
function pieceHelpers() {
  if (helpers) return helpers;
  helpers = [];
  try {
    for (let i = 0; i < HELPERS && typeof Worker !== 'undefined'; i++) {
      const w = new Worker(new URL('./yaml-piece-worker.js', import.meta.url), { type: 'module' });
      // (a helper that fails -- its module will not load -- is ready too, failed)
      w.ready = new Promise((r) => {
        const on = (e) => { if (e.data.warmed) { w.removeEventListener('message', on); r(); } };
        w.addEventListener('message', on);
        w.addEventListener('error', (e) => { w.failed = true; e.preventDefault && e.preventDefault(); r(); });
      });
      w.postMessage({ warm: true });
      helpers.push(w);
    }
  } catch { helpers = []; }
  helpersReady = Promise.all(helpers.map((w) => w.ready));
  return helpers;
}
// (a large YAML document coming: the helpers started now, while its bytes
// are read -- a helper's first start and library load cost ~1 s)
const warmHelpers = (size) => { if (size >= PIECES_MIN) pieceHelpers(); };
function askHelper(w, job) {
  return new Promise((resolve, reject) => {
    if (w.failed) { reject(new Error('YAML piece worker failed')); return; }
    const id = ++pieceSeq;
    const done = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); };
    const onMsg = (e) => { if (e.data.id !== id) return; done(); if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.conv); };
    const onErr = (e) => { done(); e.preventDefault && e.preventDefault(); reject(new Error('YAML piece worker failed')); };
    w.addEventListener('message', onMsg); w.addEventListener('error', onErr);
    w.postMessage({ id, text: job.text, opts: job.opts });
  });
}
async function yamlInPieces(Y, src) {
  const t0 = performance.now();
  const ws = src.length >= PIECES_MIN ? pieceHelpers() : [];
  if (!ws.length) return null;
  const split = yamlSplit(src, ws.length + 1);
  if (!split) return null;
  const ta = performance.now();
  const outerConv = yamlDocument(Y, split.outer, MAX_TEXT, { minSpan: 0 });
  const loc = yamlLocate(outerConv, split);
  if (!loc) return null;
  const n = split.cuts.length - 1;
  const asks = [];
  for (let q = 1; q < n; q++) asks.push(askHelper(ws[(q - 1) % ws.length], pieceJob(src, split, loc, q)));
  // (a helper's module loads through this worker's event loop: wait, at
  // most 3 s, for them to be up before this thread converts its own piece)
  await Promise.race([helpersReady, new Promise((r) => setTimeout(r, 3000))]);
  const job0 = pieceJob(src, split, loc, 0);
  const tb = performance.now();
  const sub0 = yamlDocument(Y, job0.text, MAX_TEXT, job0.opts);
  const tc = performance.now();
  let subs;
  try { subs = [sub0, ...(await Promise.all(asks))]; }
  catch { for (const w of helpers) w.terminate(); helpers = []; return null; } // (no helpers from here on)
  const td = performance.now();
  const y = yamlJoin(src, outerConv, split, loc, subs, MAX_TEXT);
  if (y) { y.pieces = n; y.ms = { helpers: subs.slice(1).map((c) => c.ms).join('/'), split: Math.round(ta - t0), outer: Math.round(tb - ta), piece0: Math.round(tc - tb), helpersAfter: Math.round(td - tc), join: Math.round(performance.now() - td) }; }
  return y;
}

// (converted: src's conversion already made; res: its JSON's tree already taken)
async function yamlResult(src, converted, res) {
  const Y = await loadYaml();
  const t0 = performance.now();
  const y = converted ?? (await yamlInPieces(Y, src)) ?? yamlDocument(Y, src, MAX_TEXT);
  const t1 = performance.now();
  res ??= parseResult(y.text);
  const t2 = performance.now();
  compact.src = y.src; ysrc = src; ylast = y;
  return { ...res, kind: 'yaml', ok: !y.errors.some((e) => e.severity === 'error'), errors: y.errors, stats: { ...res.stats, bytes: src.length }, root: descC(compact, 0), documents: y.documents, yamlEditsInPlace: !!y.segs, ...(y.pieces ? { yamlPieces: y.pieces } : {}), yamlMs: { convert: Math.round(t1 - t0), tree: Math.round(t2 - t1), ...(y.ms || {}) } }; // (yamlMs: the perf probe)
}

// a load's text in another format -> { text: its JSON text, from: what it
// was } (data.csv: a table, true or its delimiter), or null
async function convertIn(data, t) {
  if (data.csv) {
    const c = csvToJson(t, typeof data.csv === 'string' ? data.csv : undefined);
    if (c.text.length > MAX_TEXT) throw new Error(`CSV: as JSON, ${tooLarge(c.text.length)}`);
    return { text: c.text, from: { kind: 'CSV', rows: c.rows, columns: c.columns } };
  }
  return null;
}

const SHOWN_ERRORS = 200;
async function validate(schemaText) {
  const Ajv = (await import('../vendor/ajv2020.mjs')).default;
  const ajv = new Ajv({ allErrors: true, strict: false });
  const validateFn = ajv.compile(JSON.parse(schemaText));
  const doc = plainDoc();
  const valid = validateFn(doc);
  // the first SHOWN_ERRORS, each with its node's parts; the rest only counted
  // (a schema every row of a big array fails has hundreds of thousands)
  const all = validateFn.errors || [];
  const errors = all.slice(0, SHOWN_ERRORS).map((e) => ({ message: e.message, parts: pointerParts(doc, e.instancePath) }));
  return { valid, errors, total: all.length };
}

// One message at a time, in order: a command waiting on something (a file's
// bytes, a fetch, YAML pieces in the helpers) holds the next one back, so
// every command answers about the document the ones before it left.
let queue = Promise.resolve();
self.onmessage = (e) => { queue = queue.then(() => handle(e)); };
const handle = async (e) => {
  const { id, cmd } = e.data;
  await wasmReady;
  try {
    if (cmd === 'parse') {
      if (e.data.text.length > MAX_TEXT) { self.postMessage({ id, error: tooLarge(e.data.text.length) }); return; }
      if (e.data.yaml) { warmHelpers(e.data.text.length); self.postMessage({ id, ...(await yamlResult(e.data.text)) }); return; }
      // CSV: converted to JSON text here, which is then the document (its
      // text goes back with the tree)
      const y = await convertIn(e.data, e.data.text);
      const runs = wasmParse.runs, t0 = performance.now();
      const res = parseResult(y ? y.text : e.data.text);
      const wasm = wasmParse.runs > runs;
      self.postMessage({ id, ...(y ? { text: y.text, from: y.from } : null), ...res, parser: wasm ? 'wasm' : 'js', parseMs: Math.round(performance.now() - t0), parseSteps: wasm ? wasmParse.steps : null });
    } else if (cmd === 'load') {
      // a dropped file or a URL, read here as bytes: the parser takes them as
      // they are (no decode on the page, no encode here), and the text, decoded
      // once, goes back with the tree
      const t0 = performance.now();
      if (e.data.yaml && e.data.file) warmHelpers(e.data.file.size);
      const bytes = e.data.file ? new Uint8Array(await e.data.file.arrayBuffer()) : await fetchBytes(e.data.url);
      let { text: t, utf8 } = utf8Text(bytes);
      if (t.length > MAX_TEXT) { self.postMessage({ id, error: tooLarge(t.length) }); return; }
      if (e.data.yaml) { self.postMessage({ id, text: t, ...(await yamlResult(t)), readMs: Math.round(performance.now() - t0) }); return; }
      // a CSV file: its JSON text is the document (no bytes of it to hand the parser)
      const y = await convertIn(e.data, t);
      if (y) { t = y.text; utf8 = null; }
      const runs = wasmParse.runs, t1 = performance.now();
      const res = parseResult(t, { utf8 });
      const wasm = wasmParse.runs > runs;
      self.postMessage({ id, text: t, ...(y ? { from: y.from } : null), ...res, parser: wasm ? 'wasm' : 'js', readMs: Math.round(t1 - t0), parseMs: Math.round(performance.now() - t1), parseSteps: wasm ? wasmParse.steps : null });
    } else if (cmd === 'edit') {
      // the editor's changes against the text held here: applied back to front
      // (positions are in the base text), then parsed. A base or result length
      // that does not match means the two copies differ: 'stale', and the
      // caller sends the whole text instead.
      const { base, len, changes } = e.data;
      const t0 = performance.now();
      if (len > MAX_TEXT) { self.postMessage({ id, error: tooLarge(len) }); return; }
      if (ysrc !== null) {
        // YAML: the changes to its text; then only the top-level entries they
        // touch converted (yamlEdit), or, when it cannot, the whole text
        if (ysrc.length !== base) { self.postMessage({ id, stale: true }); return; }
        let y = ysrc, lo = Infinity, hi = -1;
        for (let i = changes.length - 1; i >= 0; i--) {
          const [from, to, ins] = changes[i];
          y = y.slice(0, from) + ins + y.slice(to);
          lo = Math.min(lo, from); hi = Math.max(hi, to);
        }
        if (y.length !== len) { self.postMessage({ id, stale: true }); return; }
        const t1 = performance.now();
        const Y = await loadYaml();
        const part = ylast && changes.length ? yamlEdit(Y, ylast, ysrc, y, lo, hi, MAX_TEXT) : null;
        // (its JSON's tree: spliced where the JSON changed, as a JSON edit's is)
        let res;
        if (part && compact && compact.text === ylast.text) {
          const [jf, jt] = part.jsonEdit;
          if (jt - jf === 0 && part.text.length === compact.text.length) res = takeCompact(compact); // (only comments or layout)
          else {
            const sp = editCompact(compact, part.text, jf, jt);
            if (sp && sp !== INVALID) res = takeCompact(sp);
          }
        }
        const t2 = performance.now(), r = await yamlResult(y, part ?? undefined, res);
        self.postMessage({ id, ...r, yamlSpliced: !!part, editMs: { text: Math.round(t1 - t0), splice: Math.round(t2 - t1), reply: Math.round(performance.now() - t2) } });
        return;
      }
      if (text.length !== base) { self.postMessage({ id, stale: true }); return; }
      // as pieces: no copy of the whole text (a parse reads a window of it)
      let t = typeof text === 'string' ? PieceText.of(text) : text;
      for (let i = changes.length - 1; i >= 0; i--) {
        const [from, to, ins] = changes[i];
        t = t.edit(from, to, ins);
      }
      if (t.pieces > MAX_PIECES) t = t.toString();
      if (t.length !== len) { self.postMessage({ id, stale: true }); return; }
      // re-parse only the container around the changes, into a tree with
      // errors or not, its new text valid or not (its own recovery)
      const t1 = performance.now();
      const spliced = compact && changes.length ? editCompact(compact, t, changes[0][0], changes[changes.length - 1][1]) : null;
      const t2 = performance.now();
      // the worker's ms (the perf probe prints them): text, splice, the rest
      const ms = () => ({ text: Math.round(t1 - t0), splice: Math.round(t2 - t1), reply: Math.round(performance.now() - t2) });
      if (spliced === INVALID) { const r = parseResult(t, { invalid: true }); self.postMessage({ id, ...r, editMs: ms() }); return; }
      if (spliced) { const r = takeCompact(spliced); self.postMessage({ id, spliced: true, ...r, editMs: ms() }); return; }
      const r = parseResult(t);
      self.postMessage({ id, ...r, editMs: ms() });
    } else if (cmd === 'parseShare') {
      const t = await decodeShare(e.data.payload);
      if (t.length > MAX_TEXT) { self.postMessage({ id, error: tooLarge(t.length) }); return; }
      self.postMessage({ id, text: t, ...(e.data.kind === 'yaml' ? await yamlResult(t) : parseResult(t)) });
    } else if (cmd === 'children') {
      const { parts, from, count } = e.data;
      self.postMessage({ id, ...(compact ? childrenWindowC(compact, parts, from, count) : childrenWindow(root, parts, from, count)) });
    } else if (cmd === 'locate') {
      self.postMessage({ id, loc: compact ? locateC(compact, e.data.parts) : locate(root, e.data.parts) });
    } else if (cmd === 'atOffset') {
      self.postMessage({ id, hit: compact ? atOffsetC(compact, e.data.offset) : atOffset(root, e.data.offset) });
    } else if (cmd === 'search') {
      // the compact tree is searched in place (searchC: no object view of it)
      const cap = e.data.cap ?? 500;
      const matches = compact ? (flat(), searchC(compact, e.data.query, { cap })) : root ? searchTree(root, e.data.query, { cap }) : [];
      self.postMessage({ id, matches: matches.map((m) => ({ parts: m.path, kind: m.kind, score: m.score, preview: m.preview })) });
    } else if (cmd === 'format' && ysrc !== null) {
      // YAML: written again by the yaml library -- its comments kept -- and
      // held as the new YAML text (Minify is JSON's)
      if (e.data.minify) { self.postMessage({ id, error: 'Minify is for JSON: export the document as JSON to minify it' }); return; }
      const out = formatYaml(await loadYaml(), ysrc, e.data.indent ?? 2);
      self.postMessage({ id, text: out, ...(await yamlResult(out)) });
    } else if (cmd === 'format') {
      const opts = { minify: !!e.data.minify, indent: e.data.indent ?? 2 };
      // { diff: true } (the editor holds the text): only what changed goes
      // back -- [from, to) of the old text and its replacement -- when that is
      // under half the text (a formatted document with a few edits)
      const old = flat(); // (and compact.text: Format reads it all)
      const reply = (out, res) => {
        if (e.data.diff && old != null) {
          const [p, s] = commonEnds(old, out);
          if (out.length - p - s < out.length / 2) { self.postMessage({ id, mid: out.slice(p, out.length - s), from: p, to: old.length - s, base: old.length, len: out.length, ...res }); return; }
        }
        self.postMessage({ id, text: out, ...res });
      };
      if (compact && compact.errors) {
        // a recovered tree (the page refuses Format while errors stand): written
        // from its view, as format() writes parse()'s tree, and parsed back
        const out = format(R(), opts);
        reply(out, parseResult(out));
        return;
      }
      if (compact) {
        // written from the typed arrays, with the new tree built while writing
        const t0 = performance.now(), runs = wasmFormat.runs;
        const fc = formatFast(compact, opts); // (the module, else formatCompact)
        // which formatter ran and its ms (the perf probe prints them)
        const formatter = wasmFormat.runs > runs ? 'wasm' : 'js', formatMs = Math.round(performance.now() - t0);
        reply(fc.text, { ...takeCompact(fc.compact), formatter, formatMs, formatSteps: formatter === 'wasm' ? wasmFormat.steps : null });
        return;
      }
      if (!root) { self.postMessage({ id, error: 'no document' }); return; }
      // the formatted tree comes from the formatter itself (no re-parse of
      // its output); a tree it declines (an error node) is re-parsed instead
      const fp = formatParsed(root, opts);
      if (!fp) { const out = format(root, opts); reply(out, parseResult(out)); return; }
      root = fp.root; text = fp.text;
      reply(fp.text, { ok: fp.ok, errors: fp.errors, stats: fp.stats, root: descOf(fp.root) });
    } else if (cmd === 'share') {
      self.postMessage({ id, payload: await encodeShare(ysrc ?? flat()), kind: ysrc !== null ? 'yaml' : 'json' });
    } else if (cmd === 'inspect') {
      const node = resolve(e.data.parts);
      const value = primitiveValue(node);
      self.postMessage({ id, desc: descOf(node), value, preview: detectKind(value) });
    } else if (cmd === 'schema') {
      const node = resolve(e.data.parts, { all: true });
      self.postMessage({ id, schema: e.data.parts.length ? inferSchema(node) : inferDocumentSchema(R()) });
    } else if (cmd === 'census') {
      self.postMessage({ id, census: relatedValues(R(), e.data.parts) });
    } else if (cmd === 'json') {
      // the document as JSON text (a YAML document: what it converts to)
      self.postMessage({ id, text: flat() });
    } else if (cmd === 'yaml') {
      self.postMessage({ id, text: compact ? (flat(), jsonToYamlC(compact)) : jsonToYaml(R()) });
    } else if (cmd === 'csv') {
      self.postMessage({ id, text: compact ? (flat(), csvC(compact, resolveC(compact, e.data.parts))) : toCSV(resolve(e.data.parts, { all: true })) });
    } else if (cmd === 'table') {
      const { parts, from, count } = e.data;
      self.postMessage({ id, ...(compact ? tableWindowC(compact, parts, from, count) : tableWindow(root, parts, from, count)) });
    } else if (cmd === 'validate') {
      self.postMessage({ id, ...(await validate(e.data.schemaText)) });
    } else if (cmd === 'repair') {
      if (ysrc !== null) { self.postMessage({ id, error: 'Repair is for JSON; YAML problems are listed in Problems' }); return; }
      const { jsonrepair } = await import('../vendor/jsonrepair.mjs');
      const out = jsonrepair(flat());
      self.postMessage({ id, text: out, ...parseResult(out) });
    } else if (cmd === 'jsonpath') {
      const matches = jsonPath(plainDoc(), e.data.expr);
      self.postMessage({ id, matches: matches.slice(0, 1000), total: matches.length });
    } else if (cmd === 'diff') {
      // the second document: YAML (a .yaml/.yml file, or a text that reads as
      // YAML) through its JSON; a valid JSON one through the fast parser and
      // straight to a plain value (plainC); one with errors through parse()'s recovery
      let otherPlain, otherOk = true;
      // (a picked file: read here, as a load reads one)
      const otherText = e.data.otherFile ? utf8Text(new Uint8Array(await e.data.otherFile.arrayBuffer())).text : e.data.otherText;
      if (otherText.length > MAX_TEXT) { self.postMessage({ id, error: tooLarge(otherText.length) }); return; }
      if (e.data.otherFile ? isYamlName(e.data.otherFile.name) : looksLikeYaml(otherText)) {
        const y = yamlDocument(await loadYaml(), otherText, MAX_TEXT);
        otherPlain = plainC(parseFast(y.text), 0); otherOk = !y.errors.some((x) => x.severity === 'error');
      } else {
        try { otherPlain = plainC(parseFast(otherText), 0); }
        catch (err) {
          if (err !== BAIL) throw err;
          const other = parse(otherText);
          otherPlain = toPlain(other.root); otherOk = other.ok;
        }
      }
      // each change's values as previews (a removed subtree is not posted whole)
      const changes = diff(plainDoc(), otherPlain).map((c) => ({
        kind: c.kind, path: c.path, parts: c.parts,
        ...('old' in c ? { old: diffPreview(c.old) } : {}), ...('new' in c ? { new: diffPreview(c.new) } : {}),
      }));
      self.postMessage({ id, changes, otherOk });
    } else if (cmd === 'graph') {
      self.postMessage({ id, ...graphModel(R(), e.data.parts, e.data.maxNodes ?? 200) });
    } else {
      self.postMessage({ id, error: `unknown command ${cmd}` });
    }
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};