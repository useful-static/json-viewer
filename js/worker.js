// json.place worker: the parsed tree STAYS here. The main thread receives only
// small descriptors — a window of children, a path's location, the node at an
// offset — never a clone of the whole tree. Parse, search, format, share and
// the M2 insight queries (schema, census, table, csv, validate) run off-main.
import { parse } from './json-parse.js';
import { searchTree, jsonShown } from './fuzzy.js';
import { format, formatParsed } from './format.js';
import { encodeShare, decodeShare } from './share.js';
import { lateWorker } from './late-worker.js';
import { descOf, childrenWindow, locate, locateAll, heroWalk, atOffset, toPlain, tableWindow, graphModel, arraysWalk, lastParts } from './tree-query.js';
import { resolvePath, pointerParts, parsePath } from './path.js';
import { inferSchema, inferDocumentSchema, refFanOut, REF_FANOUT, inferWithin } from './schema.js';
import { relatedValues } from './census.js';
import { toCSV, defusedCount, dupCount, jsonTextCount, missingCount, sharedCount, sheetCount } from './csv.js';
import { detectKind } from './preview.js';
import { jsonPath, previewJSON } from './jsonpath.js';
import { diff, diffPreview, diffPreviewPair } from './diff.js';
import { MAX_TEXT, SHARE_HARD_CAP, SCHEMA_MAX, YAML_VALUE_ERR, YAML_FORMAT_MAX, tooLarge, firstProblems, cutText, inexactNumberIn } from './limits.js';
import { parseCompact, parseLoose, editCompact, lineCol, settle, BAIL, INVALID, startC, endC } from './json-compact.js';
import { view, descC, resolveC, childrenWindowC, locateC, locateAllC, heroWalkC, atOffsetC, tableWindowC, searchC, numberKeyNote, csvC, jsonToYamlC, plainC, lastPartsC, graphModelC, dropCaches } from './compact-query.js';
import { commonEnds } from './common-ends.js';
import { PieceText, flatText, utf8Bytes } from './piece-text.js';
import { loadWasm, parseFast, utf8Text, wasmParse, formatFast, wasmFormat } from './wasm-parse.js';
import { loadYaml, yamlDocument, yamlEdit, yamlSplit, yamlLocate, pieceJob, runPieceJob, yamlJoin, formatYamlConverted, jsonToYaml, isYamlName, looksLikeYaml, sniffYaml } from './yaml.js';
import { csvToJson, looksLikeCsv, startsAsJson, csvDelimiterOfName } from './csv-import.js';
import { oddIndentNote } from './compact-query.js';
import { valueEnd, lineWhole, isOpenLine, decodes } from './jsonl-lines.js';
import { PIECES_MIN } from './yaml-helpers.js';
import { loadLib } from './lib-load.js';

// the WebAssembly parser (wasm/parse.wasm, built at deploy): a whole-text
// parse waits for it to compile (a few ms); without it the JS parser runs
import { mostlyJsonLines } from './yaml.js';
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
// (exact: big integers as BigInts -- diff, JSONPath; Ajv takes Numbers)
// (a plain value's path as this document's parts: tree-query lastParts)
const lastOfDoc = (parts) => (compact ? lastPartsC(compact, parts) : root ? lastParts(root, parts) : parts);
const plainDoc = (exact = false) => (compact ? (flat(), plainC(compact, 0, exact)) : toPlain(root, exact));
// a node's own text as one line, cut at max chars (a JSON string holds no raw
// line break: the ones in the text are layout)
function writtenPreview(node, max = 300) {
  if (!node || !(node.end > node.start)) return null;
  const t = flat().slice(node.start, Math.min(node.end, node.start + 4 * max)).replace(/[ \t]*\r?\n\s*/g, '');
  return t.length > max || node.end - node.start > 4 * max ? cutText(t, max - 1) + '…' : t;
}
// { all: true }: the caller reads the whole value (schema, CSV), not a few of its chars
const resolve = (parts, { all = false } = {}) => {
  if (!compact) return resolvePath(root, parts);
  if (all) flat();
  const nid = resolveC(compact, parts);
  return nid < 0 ? null : view(compact, nid);
};

// An edit's offset shift is held (json-compact settle): applied here when the
// worker is idle, a slice at a time, so a query that comes meanwhile is not
// held up behind it (it reads the shift still held)
const SETTLE_SLICE = 1 << 19;
let settling = false;
function settleIdle() {
  if (settling || !compact || !compact.shift) return;
  settling = true;
  const step = () => {
    if (!compact || settle(compact, SETTLE_SLICE)) { settling = false; return; }
    setTimeout(step, 0);
  };
  setTimeout(step, 0);
}

// Every reply goes through send: a reply's problems are its first ERR_CAP
// (300k repeated keys sent whole were ~0.4 s a keystroke), with how many
// there are (errorsTotal) and whether any is an error (hasError) -- the page
// lists 200 and counts them all
const ERR_CAP = 1000;
// The text held here, versioned: each reply with a document (root) is a new
// text, ver one more. An edit names the ver it was made against (the text the
// page's editor last took from a reply): another means the two copies differ,
// whatever their lengths -- a format the page did not apply is the same
// length as the text before it, often.
// (a plain scalar YAML 1.1 may read otherwise, roughly: yes/no/on/off/y/n, 0644, 0o17, 0b1, 1_000, 22:30 -- before
// the end of its line, a comment, a flow's end or a key's ":". A guess: the conversion says)
// (one way to read each form: [0-9]*\.?[0-9]*[eE] split 100,000 digits every way, 12.7 s, [0-9][0-9_]*[_:] "1_1_…x" 23.6 s;
// after an anchor, &a 1e5; a value on its own line -- "a:\n  yes", a flow list's "  0644" -- and after a quoted key's ":", {"a":yes})
const MAY11 = /(?:^[ \t]*|[:?-][ \t]+|[[{,][ \t]*|["'][ \t]*:[ \t]*)(?:&[^\s,[\]{}]+[ \t]+)?[-+]?(?:[yYnN]|[yY]es|YES|[nN]o|NO|[oO]n|ON|[oO]ff|OFF|0[0-9_]+|0[bo][0-9_]+|0x[0-9a-fA-F]*_[0-9a-fA-F_]*|[0-9]+[_:][0-9_.:]*|(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)[eE][-+]?[0-9]+|\.[0-9][0-9_]*|[0-9][0-9.]*_[0-9_.]*(?:[eE][-+]?[0-9]+)?|0x[0-9a-fA-F_]+)[ \t]*(?:#|$|[,\]}]|:(?:[ \t]|$))/m;
let ver = 0;
function send(msg, transfer) {
  if (msg && msg.root !== undefined) msg.ver = ++ver;
  if (msg && Array.isArray(msg.errors)) {
    const es = msg.errors;
    if (msg.errorsTotal === undefined) { msg.errorsTotal = es.length; msg.hasError = es.some((e) => e.severity === 'error'); }
    if (es.length > ERR_CAP) msg.errors = firstProblems(es, ERR_CAP); // (also a list a parser cut: its total is set)
  }
  if (transfer) self.postMessage(msg, transfer); else self.postMessage(msg);
  settleIdle();
}

// hold a compact tree; what the main thread is told of it
// (a JSON Lines line kept as its text: what is wrong with the line itself, for the list and the marks -- said as the
// parser has it, every one was "a raw newline is not allowed inside a JSON string", of a line whose "}" is missing.
// Beside the message, not in it: the page tells such a line by it)
function sayBroken(t, errors) {
  let k = 0;
  for (const e of errors) {
    if (e.said || !/^unterminated string: a raw newline/.test(e.message)) continue;
    if (++k > ERR_CAP || !/^[\r\n\s]*[,\]]/.test(t.slice(e.offset, e.offset + 200))) continue;
    const a = t.lastIndexOf('\n', e.offset - 1) + 1, l = t.slice(a, e.offset).replace(/\r$/, '').replace(a ? /^,/ : /^\s*\[/, '');
    if (!isOpenLine(l) || !decodes(l)) continue;
    // (a slip within the line before the end it brought about: {"id":2,"b":"x} "ends before its }", which is there)
    const es = parse(JSON.parse(l + '"')).errors.sort((x, y) => x.offset - y.offset), r = es.find((x) => !/^unterminated (?:object|array)/.test(x.message)) || es[0];
    if (r) e.said = `this line is not whole JSON (kept as its text): ${/^unterminated (object|array)/.test(r.message) ? `the line ends before its ${r.message.slice(-1)}` : `${r.message} (at column ${r.col} of the line)`}`;
  }
}
// (a tree from parseLoose carries its own errors and ok)
function takeCompact(c) {
  compact = c; root = null; text = c.text;
  // (written: the bytes the WebAssembly parse was given, this once -- an edit may change the tree in place)
  const bytes = c.bytes = c.written ?? utf8Bytes(text); c.written = undefined;
  // (a valid tree's problems are its repeated keys, warnings: the first
  // ERR_CAP made, not all -- send)
  if (!c.errors) {
    const errors = c.dups.slice(0, ERR_CAP).map(([ks, key]) => ({ message: `duplicate key "${key}"`, ...lineCol(c, ks), offset: ks, severity: 'warning' }));
    return { kind: 'json', ok: c.ok ?? true, errors, errorsTotal: c.dups.length, hasError: false, stats: { nodes: c.nodes, bytes, depth: c.depth }, root: descC(c, 0) };
  }
  const errors = c.errors;
  sayBroken(c.text, errors);
  if (c.errorsCut) return { kind: 'json', ok: c.ok ?? true, errors, errorsTotal: errors.length + c.errorsCut, hasError: !c.ok || errors.some((e) => e.severity === 'error'), stats: { nodes: c.nodes, bytes, depth: c.depth }, root: descC(c, 0) };
  return { kind: 'json', ok: c.ok ?? true, errors, stats: { nodes: c.nodes, bytes, depth: c.depth }, root: descC(c, 0) };
}

// a URL's bytes, at most MAX_TEXT of them: a known length is checked before
// the read, an unknown one bounds a streamed read
// A server that stops answering -- before its headers or mid-body, for
// STALL_MS -- is given up on, and a new load (the page's 'abortFetch',
// taken out of the queue) cancels one still going: the queue waits on the
// fetch, so a URL that never answered held every later command for good.
const STALL_MS = 30000;
let fetching = null; // the running fetch's AbortController
let fetchCharset = null, fetchType = '', fetchFinal = null; // the last response's charset, if it named one, its type, and where a redirect ended
async function fetchBytes(url) {
  // (a user name or password in it: the browser refuses to send one -- its own words were "Request cannot be constructed from a URL that includes credentials")
  { let u = null; try { u = new URL(url); } catch { /* the fetch says */ } if (u && (u.username || u.password)) throw new Error('the address holds a user name or password (user:…@), which browsers do not send with a request — take them out, and use a link the server accepts without them'); }
  const ac = new AbortController();
  fetching = ac;
  let timer = null, stalled = false, slow = null, refused = false;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => { stalled = true; ac.abort(); }, STALL_MS); };
  const why = (err) => (refused ? err : slow ? new Error(slow) : stalled ? new Error(`the server stopped answering (nothing for ${STALL_MS / 1000} s)`) : ac.signal.aborted ? new Error(ac.why || 'cancelled: another document was opened') : err);
  try {
    arm();
    // (the origin alone as the Referer -- some hosts refuse a fetch with
    // none, and the page's own policy is no-referrer; the worker's address
    // has no ?src= in it either way)
    const res = await fetch(url, { signal: ac.signal, referrerPolicy: 'strict-origin-when-cross-origin', cache: 'no-store' }); // (not kept on the device: a ?src= document opened offline after a restart, from the browser's HTTP cache)
    // (refused: the body stopped too -- a 404's or a too-large one's 69 MB still
    // arriving 43 s later)
    const refuse = (m) => { refused = true; ac.abort(); return new Error(m); };
    // (its words too, when short: "HTTP 404" alone dropped the server's {"error":"not found"})
    if (!res.ok) {
      // (its first 4 KB, for 3 s at most: a chunked one has no length to go by)
      let said = '';
      if (res.body && !(Number(res.headers.get('Content-Length')) > 65536)) {
        try {
          const rd = res.body.getReader(), parts = []; let got = 0;
          const stop = setTimeout(() => rd.cancel().catch(() => {}), 1500); // (the status waits no longer: a body hanging held the card 3 s)
          while (got < 4096) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; }
          clearTimeout(stop); rd.cancel().catch(() => {});
          const all = new Uint8Array(got); let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
          said = new TextDecoder().decode(all.subarray(0, 4096)).replace(/\s+/g, ' ').trim();
        } catch { /* the status alone */ }
      }
      if (/^\s*</.test(said)) said = ''; // (an HTML error page: its markup no help)
      said = said.replace(/\ufffd+$/, ''); if (/[\ufffd\u0000]/.test(said)) said = ''; // (bytes no text: an image's, not words -- a cut last character aside)
      // (its hidden characters shown as escapes: a right-to-left override turned the card's words around)
      said = said.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
      throw refuse(`HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}${said ? ' — the server said: ' + (said.length > 200 ? said.slice(0, 199) + '…' : said) : ''}`);
    }
    // (206: a part, never asked for -- it opened as the file, cut: "3 problems", or none in a CSV or JSON Lines. Taken only when its
    // Content-Range says it is all of it; another site's is not shown to a page)
    if (res.status === 206) {
      const cr = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec((res.headers.get('Content-Range') || '').trim()), n = (x) => Number(x).toLocaleString('en-US');
      if (!cr || Number(cr[1]) !== 0 || Number(cr[2]) + 1 !== Number(cr[3])) throw refuse(`HTTP 206 — the server sent ${cr ? `bytes ${n(cr[1])} to ${n(cr[2])}${cr[3] === '*' ? '' : ' of ' + n(cr[3])}` : 'a part of the file'}, not the whole of it — download the file and drop it here`);
    }
    const ct = /charset\s*=\s*"?([^";\s]+)/i.exec(res.headers.get('Content-Type') || '');
    fetchFinal = res.redirected && res.url ? res.url : null;
    fetchCharset = ct ? ct[1] : null; fetchType = (res.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    const cl = res.headers.get('Content-Length');
    if (cl && Number(cl) > MAX_TEXT) throw refuse(tooLarge(Number(cl)));
    if (!res.body) {
      const b = new Uint8Array(await res.arrayBuffer());
      if (b.length > MAX_TEXT) throw new Error(tooLarge(b.length));
      return b;
    }
    const reader = res.body.getReader();
    const chunks = []; let total = 0;
    // (a byte now and then reset the stall timer for ever: 1 byte each 10 s
    // was still "fetching" at 90 s -- given up when the last minute brought
    // under 4 KB; the whole time's average cut a slow start then 4 KB/s)
    const t0 = Date.now(), marks = [[t0, 0]];
    for (;;) {
      arm();
      const now = Date.now();
      while (marks.length > 1 && now - marks[1][0] >= 60000) marks.shift();
      if (now - t0 > 60000 && now - marks[0][0] >= 60000 && total - marks[0][1] < 4096) { slow = `the server is sending too slowly (${(total - marks[0][1]).toLocaleString('en-US')} bytes in the last minute)`; reader.cancel().catch(() => {}); ac.abort(); throw new Error(slow); }
      marks.push([now, total]);
      let got;
      try { got = await reader.read(); } catch (err) {
        // (a body the browser could not unpack: "network error" said nothing of why)
        const enc = (res.headers.get('Content-Encoding') || '').trim().toLowerCase();
        // (another site's that does not show its Content-Encoding to the page: what failed is unknown -- the likeliest said as such)
        if (!enc && !total && !ac.signal.aborted && err && err.name === 'TypeError' && new URL(res.url || url).origin !== self.location.origin) throw refuse('what the server sent could not be read as it began — the connection dropped, or its gzip or br compression is broken (the server does not let the page see which it used)');
        if (!enc && !total && !ac.signal.aborted && err && err.name === 'TypeError') throw refuse('the connection dropped before anything of the document came: try again'); // (the page's own site, whose headers all show: "network error" alone)
        if (enc && enc !== 'identity' && !total && !ac.signal.aborted && err && err.name === 'TypeError') throw refuse(`the server's ${enc} compression is broken — the browser could not unpack what it sent`); // (at the start only: a connection dropped midway is that, not the compression)
        // (cut off partway: "network error" said nothing of the part that came)
        if (total && !ac.signal.aborted && err && err.name === 'TypeError') { const len = +res.headers.get('Content-Length'); throw refuse(`the connection dropped partway — ${total.toLocaleString('en-US')} byte${total === 1 ? '' : 's'}${len > total && !(res.headers.get('Content-Encoding') || '').trim() && (res.headers.has('Content-Encoding') || new URL(res.url || url).origin === self.location.origin) ? ` of ${len.toLocaleString('en-US')}` : ''} came, then it closed: try again`); }
        throw err;
      }
      const { done, value } = got;
      if (done) break;
      total += value.length;
      if (total > MAX_TEXT) { reader.cancel().catch(() => {}); throw new Error(`document is too large (over ${MAX_TEXT / 1048576} MB — the server gave no size, reading stopped there); the limit is ${MAX_TEXT / 1048576} MB`); } // ("100.2 MB": where it stopped, not its size)
      chunks.push(value);
    }
    return join(chunks, total);
  } catch (err) { throw why(err); }
  finally { clearTimeout(timer); if (fetching === ac) fetching = null; }
}
// gzip's bytes, unpacked -- no more than MAX_TEXT of them (a small file may
// unpack to gigabytes). Each member in turn: Chromium's stream stops at the
// end of the first and errors on the rest -- cat a.gz b.gz, a log
// rotated by appending. The next member starts where the 8-byte trailer
// ends, its ISIZE the length just unpacked.
async function gunzip(bytes) {
  if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot unpack gzip files — unpack it first, then open it');
  const chunks = []; let total = 0, off = 0;
  while (off < bytes.length) {
    const r = chunked(bytes, off).pipeThrough(new DecompressionStream('gzip')).getReader();
    const first = chunks.length;
    let size = 0, failed = false;
    try {
      for (;;) {
        const { done, value } = await r.read();
        if (done) break;
        total += value.length; size += value.length;
        if (total > MAX_TEXT) { r.cancel().catch(() => {}); throw new Error(`document is too large (over ${MAX_TEXT / 1048576} MB unpacked); the limit is ${MAX_TEXT / 1048576} MB`); } // ("100.1 MB": where it stopped reading, not its size)
        chunks.push(value);
      }
    } catch (err) { if (/too large/.test(err.message)) throw err; failed = true; }
    if (!failed) break;
    // (where only zeros follow, the member's end is where a trailer of its
    // CRC and length is: by the length alone, a member cut short with 0 bytes
    // out matched the zero fill, and half a document opened as all of it.
    // The CRC is reckoned then only -- for every member it doubled the time)
    let crc = null;
    const crcOf = () => {
      if (crc === null) { let c = 0xffffffff; for (let q = first; q < chunks.length; q++) { const v = chunks[q]; for (let x = 0; x < v.length; x++) c = CRC_T[(c ^ v[x]) & 0xff] ^ (c >>> 8); } crc = (c ^ 0xffffffff) >>> 0; }
      return crc;
    };
    let next = nextMember(bytes, off, size, crcOf);
    if (next < 0) {
      // (Chromium drops what it had unpacked but not yet handed over when the
      // next member's bytes error it: a first member of 256 KB came out as
      // 128 KB, its length matched no trailer, and cat a.gz b.gz was "not a
      // gzip file". Each later header tried as the member's end instead: only
      // the member's own bytes, whole, unpack with no error)
      total -= size; chunks.length = first;
      next = -1;
      // (only ends whose trailer's length is at least what came out, and 8
      // tried at most: each try unpacks the member again -- a stored member
      // with a header-like run every 4 KB took 20 s for 8 MB)
      let tries = 0;
      for (const k of heads(bytes, off + 18)) {
        if (u32(bytes, k - 4) < size) continue;
        if (++tries > 8) break;
        const got = await whole(bytes.subarray(off, k), total);
        if (got) { for (const v of got) { chunks.push(v); total += v.length; } next = k; break; }
      }
      if (next < 0) throw new Error(off > 0 ? 'the gzip file is cut short or damaged after its first part' : bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 8 ? 'the gzip file is cut short or damaged (or has bytes after its end)' : 'not a gzip file it could unpack');
    }
    off = next;
  }
  return join(chunks, total);
}
// (the starts of later members, then the end of the data before any zero
// fill: where a member might end)
function* heads(b, from) {
  let last = b.length - 1;
  while (last >= 0 && b[last] === 0) last--;
  for (let k = from; k + 3 <= last + 1; k++) if (b[k] === 0x1f && b[k + 1] === 0x8b && b[k + 2] === 8) yield k;
  yield last + 1;
}
// (one member's bytes unpacked: its pieces, or null where they are not one
// whole member)
async function whole(part, before) {
  const r = chunked(part, 0).pipeThrough(new DecompressionStream('gzip')).getReader();
  const out = []; let n = before;
  try {
    for (;;) {
      const { done, value } = await r.read();
      if (done) return out;
      n += value.length;
      if (n > MAX_TEXT) { r.cancel().catch(() => {}); throw new Error(`document is too large (over ${MAX_TEXT / 1048576} MB unpacked); the limit is ${MAX_TEXT / 1048576} MB`); }
      out.push(value);
    }
  } catch (err) { if (/too large/.test(err.message)) throw err; return null; }
}
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const u32 = (b, k) => (b[k] | (b[k + 1] << 8) | (b[k + 2] << 16) | (b[k + 3] << 24)) >>> 0;
// (the next member's start; or the end, when only zeros follow the trailer
// of a member that gave bytes -- tape-block padding, which zcat skips)
function nextMember(b, off, size, crcOf) {
  const want = size >>> 0;
  let last = b.length - 1;
  while (last >= 0 && b[last] === 0) last--;
  for (let k = off + 18; k <= b.length; k++) {
    if (u32(b, k - 4) !== want) continue;
    if (k > last) { if (size > 0 && u32(b, k - 8) === crcOf()) return b.length; continue; }
    if (k + 3 <= b.length && b[k] === 0x1f && b[k + 1] === 0x8b && b[k + 2] === 8) return k;
  }
  return -1;
}
// bytes from off, as a stream of 64 KiB views: a Blob of the rest copied it
// whole for each member -- 965 members of a 60 MB file took 16 s
function chunked(b, off) {
  return new ReadableStream({
    pull(ctl) {
      if (off >= b.length) { ctl.close(); return; }
      const end = Math.min(b.length, off + 65536);
      ctl.enqueue(b.slice(off, end)); off = end;
    },
  }, { highWaterMark: 0 });
}
function join(chunks, total) {
  const buf = new Uint8Array(total); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return buf;
}

// { invalid: true }: the text is known not to parse (editCompact said so),
// so the compact attempt -- up to its syntax error -- is skipped;
// { utf8 }: the text's own UTF-8 bytes (a load read them), for the parser
// (a Format that changes line ends only -- a file of CRLF, or CR, with no \n alone: the text held stays, as the page's does. Swapped for
// the \n one, every offset asked for after was off by a character a line)
const onlyEnds = (old, out) => old != null && old.includes('\r') && !/(?:^|[^\r])\n/.test(old) && old.replace(/\r\n?/g, '\n') === out;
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
  return { kind: 'json', ok: res.ok, errors: res.errors, ...(res.errorsTotal ? { errorsTotal: res.errorsTotal, hasError: !res.ok || res.errors.some((e) => e.severity === 'error') } : {}), stats: res.stats, root: descOf(res.root) };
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
let ylast = null, ysrcLoaded = null; // (the text ylast converted: an export's notes read from it while the text is that)
// A large YAML document converts in pieces side by side: this worker converts
// the text around the split and one piece, helper workers (one fewer than the
// cores, at most 4: js/yaml-piece-worker.js) the others, and yamlJoin puts
// them together -- exactly the whole conversion's answer, or null and the
// whole text is converted here. Each piece converts on yaml-fast.js where it
// can (5 MB in pieces: ~0.25-0.3 s, against ~0.5 s whole), else the yaml
// library (~1 MB/s; 4 pieces side by side take ~30% of one conversion's time).
// The helpers are the page's (js/yaml-helpers.js: started there, their
// modules load through the page's idle event loop, not this busy one); this
// worker gets a message port to each ('helpers'), and hears of one that
// failed to start ('helperFailed'). Without them, a document converts whole.
let helpers = [], pieceSeq = 0;
function setHelpers(ports) {
  helpers = ports.map((port) => {
    const h = { port, failed: false, pending: new Map() };
    port.onmessage = (e) => {
      // (a late answer: alive. A success, asked again at once -- marked failed
      // for being slow, it stayed so all session; an error, again in a minute: a
      // helper erring late on every piece cost the deadline on every load)
      if (!e.data.error) { h.failed = h.failed && h.dead; h.retryAt = 0; } else if (h.failed && !h.dead) h.retryAt = Date.now() + 60000;
      const p = h.pending.get(e.data.id);
      if (!p) return;
      h.pending.delete(e.data.id);
      if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data.conv);
    };
    return h;
  });
}
function helperFailed(i) {
  const h = helpers[i];
  if (!h) return;
  h.failed = true; h.dead = true; // (the page saw it fail: not asked again)
  for (const [, p] of h.pending) p.reject(new Error('YAML piece worker failed'));
  h.pending.clear();
}
function askHelper(h, job) {
  return new Promise((resolve, reject) => {
    if (h.failed) { reject(new Error('YAML piece worker failed')); return; }
    const id = ++pieceSeq;
    h.pending.set(id, { resolve, reject });
    h.port.postMessage({ id, job, maxLen: MAX_TEXT }); // (the JSON's cap, as the worker's own conversions have)
  });
}
async function yamlInPieces(Y, src) {
  const t0 = performance.now();
  const now = Date.now();
  for (const h of helpers) if (h.failed && !h.dead && h.retryAt && now >= h.retryAt) { h.failed = false; h.retryAt = 0; }
  const ws = src.length >= PIECES_MIN ? helpers.filter((h) => !h.failed) : [];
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
  // (handled even when this piece throws -- too large -- before they are awaited:
  // 4 uncaught rejections in the console)
  for (const a of asks) a.catch(() => {});
  const job0 = pieceJob(src, split, loc, 0);
  const tb = performance.now();
  const sub0 = runPieceJob(Y, job0, MAX_TEXT);
  const tc = performance.now();
  let subs;
  // (a helper that died answers nothing -- closed, its port still open: the
  // conversion waited 40 s, every command behind it. The pieces have the
  // time this one's took, eight times over, and 3 s at least for 1 MB, 10 s from
  // 8 MB on (10 s for any: a 1 MB text that converts whole in 0.5 s waited them all),
  // then the text converts whole; the helpers that did not answer are not asked
  // again until they do)
  let late;
  const wait = new Promise((_, rej) => { late = setTimeout(() => rej(new Error('late')), Math.max(Math.min(10000, 2000 + src.length / 1000), 8 * (tc - tb))); });
  try { subs = [sub0, ...(await Promise.race([Promise.all(asks), wait]))]; }
  catch (err) {
    clearTimeout(late);
    if (err.message === 'late') for (const h of ws) if (h.pending.size) { h.failed = true; for (const [, p] of h.pending) p.reject(new Error('YAML piece worker did not answer')); h.pending.clear(); }
    return null;
  }
  clearTimeout(late);
  // (a piece that failed: the whole text converts, here, and says why; a
  // helper that died is marked failed by the page's 'helperFailed')
  const td = performance.now();
  const y = yamlJoin(Y, src, outerConv, split, loc, subs, MAX_TEXT);
  if (y) { y.pieces = n; y.ms = { helpers: subs.slice(1).map((c) => c.ms).join('/'), split: Math.round(ta - t0), outer: Math.round(tb - ta), piece0: Math.round(tc - tb), helpersAfter: Math.round(td - tc), join: Math.round(performance.now() - td) }; }
  return y;
}

// (converted: src's conversion already made; res: its JSON's tree already taken)
// A YAML text that does not convert: held as it is, its value null, the
// error its one problem (so Format and export refuse it)
function unconvertible(src, message) {
  const res = parseResult('null');
  const one = (v) => new Int32Array([v]);
  compact.src = { start: one(0), end: one(src.length), key: one(-1) }; ysrc = src; ylast = null;
  return { ...res, kind: 'yaml', ok: false, errors: [{ message, line: 1, col: 1, offset: 0, severity: 'error' }], errorsTotal: undefined, hasError: undefined,
    stats: { ...res.stats, bytes: utf8Bytes(src) }, root: descC(compact, 0), documents: 1, yamlEditsInPlace: false };
}
async function yamlResult(src, converted, res) {
  const Y = await loadYaml();
  const t0 = performance.now();
  const y = converted ?? (await yamlInPieces(Y, src)) ?? yamlDocument(Y, src, MAX_TEXT);
  const t1 = performance.now();
  res ??= parseResult(y.text);
  const t2 = performance.now();
  compact.src = y.src; ysrc = src; ylast = y; ysrcLoaded = src;
  // (its JSON's own errors -- nested past 1,000 levels -- the YAML's too: a
  // YAML 1,001 deep showed valid at depth 1000, its export then refused)
  const jsonErr = (res.errors || []).find((e) => e.severity === 'error');
  const errors = jsonErr ? [{ message: `YAML: as JSON, ${jsonErr.message}`, line: 1, col: 1, offset: 0, severity: 'error' }, ...y.errors] : y.errors.slice();
  { const w = numberKeyNote(compact, src); if (w) { const i = errors.findIndex((e) => e.offset > w.offset); errors.splice(i < 0 ? errors.length : i, 0, w); } }
  { const w = oddIndentNote(compact, src); if (w) { const i = errors.findIndex((e) => e.offset > w.offset); errors.splice(i < 0 ? errors.length : i, 0, w); } }
  return { ...res, kind: 'yaml', ok: !errors.some((e) => e.severity === 'error'), errors, errorsTotal: undefined, hasError: undefined, // (the YAML's problems: send counts them)
    stats: { ...res.stats, bytes: utf8Bytes(src) }, root: descC(compact, 0), documents: y.documents, yamlEditsInPlace: !!y.segs, ...(y.pieces ? { yamlPieces: y.pieces } : {}), yamlMs: { convert: Math.round(t1 - t0), tree: Math.round(t2 - t1), ...(y.ms || {}) } }; // (yamlMs: the perf probe)
}

// a load's text in another format -> { text: its JSON text, from: what it
// was } (data.csv: a table, true or its delimiter), or null
// JSON Lines (.jsonl / .ndjson): one value a line -- read as an array of
// them. Its first line a whole value, a second one after it: as one JSON text
// it read as record 1 and "unexpected trailing content", a bad line at
// 500,000 never said. Each line kept on its line: a problem's line number
// is the file's
function looksLikeJsonl(t, named = false) {
  const lines = [];
  for (let i = 0, n = 0; i < t.length && lines.length < 2 && n < 1e6; n++) {
    let j = t.indexOf('\n', i); if (j < 0) j = t.length;
    const line = t.slice(i, j).trim(); i = j + 1;
    if (line && !/^\/[/*]/.test(line.replace(/^\uFEFF/, ''))) lines.push(line); // (comments passed over: two at the top read the file as one value)
  }
  // (named JSON Lines -- .jsonl, application/x-ndjson: a line a number or a string too)
  // (named so, one line is one too: {"a":1} in a .jsonl was an object, two lines an array)
  const mostly = lines.length >= 2 && mostlyJsonLines(t); // (a line of words first, or second: the rest are lines all the same)
  if (!(lines.length >= 2 || (named && lines.length === 1)) || !(named || mostly || lines.every((l) => /^[[{]/.test(l)))) return false;
  // (one of the first two a whole value: a first line cut short was the whole file read as one value)
  if (!mostly && !lines.slice(0, 2).some((l) => lineWhole(l.replace(/^\uFEFF/, '')) && /^[[{]/.test(l) ? isJsonValue(l.replace(/^\uFEFF/, '')) : isJsonScalar(l))) return false;
  // (its lines one value's shape each -- opened and closed on it, or a
  // scalar: two pretty-printed objects one after the other were read as
  // lines, the commas put in made errors of their own. A few lines not --
  // one cut short, a comment -- are the file's problems, said at their
  // line: one alone read the whole file as one value)
  let n = 0, bad = 0;
  for (let i = 0; i < t.length;) {
    let j = t.indexOf('\n', i); if (j < 0) j = t.length;
    const l = t.slice(i, j).trim().replace(/^\uFEFF/, ''); i = j + 1;
    if (!l || /^\/[/*]/.test(l)) continue; // (a comment: neither)
    n++;
    // (named so, a long string a line is one: three of 1,000+ characters were read as one value)
    if (/^[[{]/.test(l) ? !/[\]}]$/.test(l) : (!named && l.length > 1000) || !isJsonScalar(l)) bad++;
  }
  // (a broken line kept as its text now, not spread into the next: a quarter
  // of them -- 2 of 50 read the file as one value, 48 records lost)
  // (named so, half: its name says lines -- 2 of 4 broken read it as one value,
  // Repair nested the records; pretty-printed JSON is still all lines broken)
  return bad <= Math.max(1, n / (named ? 2 : 4));
}
function isJsonValue(l) { try { JSON.parse(l); return true; } catch { return false; } }
function isJsonScalar(l) { try { const v = JSON.parse(l); return v === null || typeof v !== 'object'; } catch { return false; } }
function jsonlToJson(t) {
  // (the comma at the end of the value before: a problem's column is the file's too)
  // (a line not whole -- brackets or a string left open -- kept as its text:
  // an unterminated string from its first column, which the parser ends at
  // the line's end, its problem said there. The lines after it were read
  // into it -- "4 lines read" over a tree of 2. In the text, not beside it:
  // every parse of it -- an edit, Back, a CR file's -- says it again; the
  // comma after it on the next line, not in it)
  const out = t.split('\n'); let n = 0, last = -1, lastOpen = false, broken = 0; const marks = [];
  for (let i = 0; i < out.length; i++) {
    if (!out[i].trim()) continue;
    if (out[i].charCodeAt(0) === 0xfeff) { out[i] = ' ' + out[i].slice(1); marks.push(i); } // (a BOM on each line -- files joined with cat: "unexpected character U+FEFF"; a space, its columns the file's)
    const cr = /\r$/.test(out[i]), body = cr ? out[i].slice(0, -1) : out[i];
    // (a comment alone on its line: kept as its text, as a broken line -- read raw,
    // "unexpected /" and a false "expected , or ]" after each; this parser takes no comments)
    const open = !lineWhole(body) || !body.slice(0, valueEnd(body)).trim();
    let pre = '';
    // (the comma right after the value before -- before a comment after it: at the line's end it was in the comment)
    if (last < 0) pre = '['; else if (lastOpen) pre = ','; else { const l = out[last], cr = /\r$/.test(l) ? 1 : 0, e = valueEnd(cr ? l.slice(0, -1) : l); out[last] = l.slice(0, e) + ',' + l.slice(e); }
    if (open) { out[i] = JSON.stringify(out[i]).slice(0, -1); broken++; } // (its CR in it, escaped: a raw one is a problem of its own)
    out[i] = pre + out[i];
    last = i; lastOpen = open; n++;
  }
  // (its line ends kept; a file ending in one: "]" on the line after, not after a blank line)
  const joined = out.join('\n');
  const text = /\n$/.test(joined) ? joined + ']' : joined + (t.includes('\r\n') && !lastOpen ? '\r\n]' : '\n]');
  return { text, values: n, broken, marks: marks.length ? marks : null }; // (marks: Download writes them back)
}
// a JSON text sequence (RFC 7464) as one array: each record from its mark
// to the next -- pretty-printed, a scalar -- the marks outside strings put as
// "[" and "," in their places (a problem's place is the file's), an empty
// record's as a space. null for one record or none: the marks dropped
function seqToJson(t) {
  const marks = []; let s = false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (s) { if (c === 92) i++; else if (c === 34 || c === 10) s = false; continue; } // (a raw newline ends a broken string, as the parser does)
    if (c === 34) s = true; else if (c === 0x1e) marks.push(i);
  }
  let out = '', prev = 0, rows = 0;
  const parts = [];
  for (let k = 0; k < marks.length; k++) {
    const m = marks[k], to = k + 1 < marks.length ? marks[k + 1] : t.length;
    const empty = !t.slice(m + 1, to).trim();
    parts.push(t.slice(prev, m), empty ? ' ' : rows++ ? ',' : '[');
    prev = m + 1;
  }
  if (rows < 2) return null;
  parts.push(t.slice(prev)); out = parts.join('');
  return { text: out + ']', rows };
}
// (whole signatures, with the bytes no text has: "RIFF,size" and "GIF8,x"
// were CSV, "%PDF is…" text)
const MAGIC = [[[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG image'], [[0xff, 0xd8, 0xff], 'a JPEG image'], [[0x47, 0x49, 0x46, 0x38, -1, 0x61, -2], 'a GIF image'], [[0x25, 0x50, 0x44, 0x46, 0x2d, -3], 'a PDF'], [[0x50, 0x4b, 0x03, 0x04], 'a ZIP archive'], [[0x7f, 0x45, 0x4c, 0x46], 'a program (ELF)']];
// (and these, by their own signatures: read as windows-1252 they opened as
// "0 nodes" -- jq.wasm, a program, a database. Not MZ: two letters a
// table's first cell may be; a Windows program's NULs say it)
MAGIC.push([[0x00, 0x61, 0x73, 0x6d], 'a WebAssembly module'], [[0x7f, 0x45, 0x4c, 0x46], 'a Linux program (ELF)'], [[0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00], 'an SQLite database'], [[0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 'an Excel, Word or Outlook file, an old one or one with a password']);
const FREE = { [-1]: (x) => x === 0x37 || x === 0x39, [-2]: () => true, [-3]: (x) => x >= 0x30 && x <= 0x39 };
// (a .csv holding JSON: it parses, or it ends as it began -- "[INFO]
// start,ok" starts as JSON too, and is a table; [{"a":1},] is JSON with a
// problem, and as a table was "0 rows", the data gone)
function isJson(t) { try { JSON.parse(t); return true; } catch { return false; } }
// (and what follows the bracket is JSON's: a value or a key -- "[INFO]
// start,ok ... [low]" and "{id},name ... {x}" end as they begin too, tables)
// JSON with problems -- its first bracket closed by its last character
// ("[INFO] start,ok ... [low]", "{id},name", "[1],[2]" close theirs at once:
// tables; "[NaN, 1]", "{a: 1}", JSONC do not), or JSON Lines, a value a line.
// (Rows of equal fields read as a table took those too, and NaN, JSON5 and
// JSONC came out as "0 rows".)
function jsonish(t) {
  if (isJson(t)) return true;
  const s = t.replace(/^\ufeff/, '').trim(), a = s[0];
  if (a !== '[' && a !== '{') return false;
  return closesAtEnd(s);
}
// (each bracket at depth 0 closed, and only whitespace -- or the next value's
// bracket -- after it, to the end: JSON Lines and {"a":1}{"b":2} too, a value
// each; strings "..." (one line: a quote in a CSV cell, "[a "b],c", is no
// string) and comments passed over. Stops at the first other character
// after a close: a 68 MB log of "[INFO] ..." lines read 334 ms, all of it.)
function closesAtEnd(s) {
  let depth = 0, prev = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const before = prev; // (the last character, spaces and quotes aside, before this one)
    if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r' && c !== "'" && c !== '"') prev = c;
    if (depth === 0) {
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') continue;
      if (c !== '[' && c !== '{') return false;
    }
    // ('...' a string where a key or value starts -- after { [ , : -- as JSON5
    // writes it; elsewhere an apostrophe: "[it's],b")
    if (c === '"' || (c === "'" && /[{[,:]/.test(before))) { let j = i + 1; while (j < s.length && s[j] !== c && s[j] !== '\n') { if (s[j] === '\\') j++; j++; } if (s[j] !== c) return false; i = j; prev = c; continue; }
    if (c === '/' && s[i + 1] === '/') { const j = s.indexOf('\n', i); i = j < 0 ? s.length : j; continue; }
    if (c === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); i = j < 0 ? s.length : j + 1; continue; }
    if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') depth--;
  }
  return depth === 0;
}
// (random bytes: control characters AND high ones throughout -- text with
// controls in it, a FileMaker CSV's \x0b, a JSON text sequence's RS, NUL
// padding, is mostly ASCII, and was refused by the controls alone)
function looksRandom(t) {
  const n = Math.min(t.length, 4096); let c = 0, h = 0;
  for (let i = 0; i < n; i++) { const x = t.charCodeAt(i); if ((x < 32 && x !== 9 && x !== 10 && x !== 13 && x !== 27) || x === 127) c++; else if (x >= 128) h++; }
  return n > 0 && c / n > 0.02 && h / n > 0.2;
}
// (a spreadsheet or a document, by the names its ZIP lists at its end, or a .ods's own type at its start: "a ZIP archive" was
// said of a workbook, to somebody who knows it as Excel's)
const OFFICE = [['xl/', 'an Excel workbook'], ['word/', 'a Word document'], ['ppt/', 'a PowerPoint presentation'], ['opendocument.spreadsheet', 'a spreadsheet (ODS)'], ['opendocument.text', 'a text document (ODT)'], ['opendocument.presentation', 'a presentation (ODP)']];
// (the names in the ZIP's own list, where its end record says; null with none: cut off, or past 4 GB)
function zipNames(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let e = b.length - 22; e >= 0 && e >= b.length - 65558; e--) {
    if (v.getUint32(e, true) !== 0x06054b50 || e + 22 + v.getUint16(e + 20, true) !== b.length) continue;
    const names = []; let p = e - v.getUint32(e + 12, true); if (p < 0) return null;
    while (names.length < 20000 && p + 46 <= e && v.getUint32(p, true) === 0x02014b50) { const n = v.getUint16(p + 28, true); names.push(String.fromCharCode(...b.subarray(p + 46, p + 46 + Math.min(n, 40)))); p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true); }
    return names.length ? names : null;
  }
  return null;
}
function zipKind(b) {
  const latin = (x) => new TextDecoder('windows-1252').decode(x), head = latin(b.subarray(0, 4096)), tail = latin(b.subarray(Math.max(0, b.length - 65536)));
  if (head.includes('mimetypeapplication/vnd.oasis.')) return (OFFICE.slice(3).find(([n]) => head.includes(n)) || [])[1];
  // (each name by its start: a Word or PowerPoint file with a chart holds a workbook whole, "xl/" in it, as a ZIP of one does,
  // and three packed bytes are "xl/" by chance -- each was "an Excel workbook"; one of 1,500 parts was "a ZIP archive")
  const names = zipNames(b);
  if (names) return names.includes('[Content_Types].xml') ? (OFFICE.slice(0, 3).find(([n]) => names.some((x) => x.startsWith(n))) || [])[1] : undefined;
  return (head + tail).includes('[Content_Types].xml') ? (OFFICE.slice(0, 3).find(([n]) => tail.includes(n)) || [])[1] : undefined;
}
// (what helps, for the message)
const officeHint = (kind) => (/^an? (?:Excel|spreadsheet)/.test(kind) ? ' — a workbook saved as CSV in its own program opens here' : '');
function binaryKind(b) {
  if (b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4) { const k = zipKind(b); if (k) return k; }
  for (const [m, name] of MAGIC) if (b.length >= m.length && m.every((x, i) => (x < 0 ? FREE[x](b[i]) : b[i] === x))) return name;
  // (RIFF: a size in binary, then its form -- WEBP, WAVE, AVI)
  // (a Windows program: MZ, and at the offset its header gives, PE\0\0 -- not
  // MZ alone, two letters a table's first cell may be; NULs in text are no
  // sign: NUL-separated Latin-1 records were refused by them)
  // (a DOS header: its header size, 2 paragraphs or more, and its relocation table inside the 64 bytes' range -- NULs alone took "MZ\0...Maputo")
  // (and its overlay number 0, pages 1 or more, the last page's bytes under 512: UTF-16 text from U+5A4D has a character in each)
  if (b.length >= 64 && b[0] === 0x4d && b[1] === 0x5a) { const w = (o) => b[o] | (b[o + 1] << 8), hdr = w(8), rel = w(0x18); if (hdr >= 2 && hdr <= 0x1000 && rel <= 0x400 && w(0x1a) === 0 && w(4) >= 1 && w(2) < 512) return 'a DOS or Windows program'; }
  if (b.length >= 64 && b[0] === 0x4d && b[1] === 0x5a) { const o = b[0x3c] | (b[0x3d] << 8) | (b[0x3e] << 16) | (b[0x3f] << 24); if (o > 0 && o + 4 <= b.length && b[o] === 0x50 && b[o + 1] === 0x45 && b[o + 2] === 0 && b[o + 3] === 0) return 'a Windows program'; }
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && /^(WEBP|WAVE|AVI )$/.test(String.fromCharCode(b[8], b[9], b[10], b[11]))) return 'a RIFF file (WebP, WAV, AVI)';
  // (other compressors -- only gzip is unpacked here: their bytes were shown
  // as Windows-1252 noise; a zlib stream's 2-byte header too)
  if (b.length >= 4 && b[0] === 0x42 && b[1] === 0x5a && b[2] === 0x68 && b[3] >= 0x31 && b[3] <= 0x39) return 'bzip2-compressed (only gzip is unpacked here)';
  if (b.length >= 6 && b[0] === 0xfd && b[1] === 0x37 && b[2] === 0x7a && b[3] === 0x58 && b[4] === 0x5a && b[5] === 0) return 'xz-compressed (only gzip is unpacked here)';
  if (b.length >= 4 && b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) return 'zstd-compressed (only gzip is unpacked here)';
  // (by control bytes no text has: 0x80-0x9f are UTF-8's own, "x^2: €" was zlib)
  if (b.length > 2 && b[0] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(b[1]) && b.subarray(0, 64).some((x) => x < 9 || (x > 13 && x < 32 && x !== 27))) return 'zlib-compressed (only gzip is unpacked here)';
  return null;
}
// (a file saved again, moved or removed since it was picked: the browser's own words were "typically due to permission problems…")
const fileBytes = (f) => f.arrayBuffer().then((b) => new Uint8Array(b), (err) => { throw /^Not(?:Readable|Found)Error$/.test(err && err.name) ? new Error('the file could not be read — it was changed, moved or removed since it was picked, or may not be read here; pick it again') : err; });
async function convertIn(data, t) {
  // (JSON text sequences, application/json-seq: each record after a U+001E -- dropped, one unit a line)
  // (and one record alone, or pretty-printed ones: the marks dropped all the same)
  const seq = !data.csv && !data.yaml && t.charCodeAt(0) === 0x1e;
  // (each record from its mark to the next -- pretty-printed or a scalar:
  // the marks put as "[" and "," in their places, so a problem's place is the file's)
  if (seq) { const q = seqToJson(t); if (q) return { text: q.text, from: { kind: 'JSON text sequence', rows: q.rows } }; t = t.replace(/^\u001e/gm, ''); } // (one record, or marks only at the start: as before -- the marks dropped, JSON Lines if lines)
  if (data.jsonl && !data.csv && !data.yaml && looksLikeJsonl(t, !!data.jsonlHint)) {
    const bom = t.charCodeAt(0) === 0xfeff, c = jsonlToJson(bom ? t.slice(1) : t);
    if (c.text.length > MAX_TEXT) throw new Error(`JSON Lines: as JSON, ${tooLarge(c.text.length)}`);
    return { text: c.text, from: { kind: 'JSON Lines', rows: c.values, bom, endNl: /\n$/.test(t), broken: c.broken, marks: c.marks } }; // (its BOM and final line end: Download writes it back as it was)
  }
  if (seq) return { text: t, dropped: true }; // (its marks taken out: the page's text the parsed one -- a click selected one character off)
  if (data.csv) {
    const c = csvToJson(t, typeof data.csv === 'string' ? data.csv : undefined, !!data.csvPipe, MAX_TEXT); // (| sniffed in an opened file only: a pasted markdown table or shell line was one)
    if (c.over) throw new Error(`${c.delim === '\t' ? 'TSV' : 'CSV'}: as JSON, past the ${MAX_TEXT / 1048576} MB limit by row ${c.rows.toLocaleString('en-US')} — JSON is larger (the keys on every row, quotes and line breaks escaped); open part of it`);
    if (c.text.length > MAX_TEXT) throw new Error(`${c.delim === '\t' ? 'TSV' : 'CSV'}: as JSON, ${tooLarge(c.text.length)}`);
    return { text: c.text, from: { kind: c.delim === '\t' ? 'TSV' : 'CSV', rows: c.rows, columns: c.columns, renamed: c.renamed, extraCols: c.extraCols, jsonCells: c.jsonCells, shortRows: c.shortRows, numHeader: c.numHeader, blankRows: c.blankRows, blankSkipped: c.blankSkipped, pastQuote: c.pastQuote, delim: c.delim, guessed: c.guessed } };
  }
  return null;
}

// A schema with a "pattern" is validated in a worker of its own
// (js/validate-worker.js), ended VALIDATE_MS after it is ready: a pattern
// backtracking on a long value held this one -- every step queued -- for two
// minutes. Any other schema here, as before: copying a 95 MB document to
// another worker took 185% of the time, and a slow uniqueItems on 30,000
// items was stopped, blamed on a pattern it had not
const UNIQUE_MS = 100000; // (uniqueItems: 100,000 distinct strings took 52 s, and finished; under the page's 120 s request limit -- at 120 s that came first, "worker timeout")
const VALIDATE_MS = 30000, SMALL_DOC = 20 * 1048576; // (up to it apart, so a new load stops it -- in place, a 5.5 MB uniqueItems held a paste 4 minutes; the copy costs, the worker is kept)
const FAN_MB_IN_PLACE = 500;
let vWorker = null; // (kept between validations: a new one and its validator loaded each time cost 60 ms)
let fetchGen = 0, fetchWhy = null;
let abortGen = 0; // (a validation asked before a new load: not run on the document gone)
let diffGen = 0; // (the same for a Diff)
let validating = null; // (the running one's stop: a new load ends it)
let notifyStop = false; // (the request asked to be told when it can be stopped)
let validatedApart = false; // (the last validate() went to its own worker: its answer is sent when it comes, the queue goes on)
function validateApart(schemaText, doc) {
  // (by the schema's keys as parsed: "pat\u0074ern" passed the text's test.
  // And any schema on a document under SMALL_DOC: its copy is cheap, and a
  // slow uniqueItems on 60,000 items could then be stopped by a new load)
  // (uniqueItems too: compares every pair -- on 1.7M items the worker never answered again, and every command waited behind it)
  // (true only: "uniqueItems": false, or a property named so, copied 99 MB for nothing; and given 2 minutes -- 100,000 strings take 52 s)
  // (a $ref too -- allOf of two refs to the next, 40 deep, is 2^40 checks: no limit, the page gave up at 2 minutes and the worker ran on)
  let risky = true, uniq = false, refs = true, fans = true, fanOut = Infinity; try { const sj = JSON.parse(schemaText); fanOut = refFanOut(sj); fans = fanOut > REF_FANOUT; const st = JSON.stringify(sj); uniq = /"uniqueItems"\s*:\s*true/.test(st); risky = /"(?:pattern|patternProperties)"\s*:/.test(st); refs = /"\$(?:ref|dynamicRef)"\s*:/.test(st); } catch { /* (the validator says what is wrong with it) */ }
  const small = (compact ? compact.text.length : text.length) < SMALL_DOC;
  // (each value checked fanOut times, over all of it: past some 2 s in place
  // -- 4.3 ms a check an MB, 100 anyOf branches over 50 MB ran 57 s and on,
  // no Stop, every command behind it -- apart, where Stop and the limit are;
  // its copy, 1.8 s of 50 MB, is then the lesser cost)
  // (an enum compares each value with each of its members: 1000 of them over 22 MB ran in place, no Stop, a paste waiting 6 s behind it)
  let enumN = 0; try { const walk = (s, d) => { if (!s || typeof s !== 'object' || d > 200) return; if (Array.isArray(s.enum)) enumN = Math.max(enumN, s.enum.length); for (const v of Object.values(s)) walk(v, d + 1); }; walk(JSON.parse(schemaText), 0); } catch { /* (not JSON: refused below) */ }
  if ((fanOut + enumN) * (compact ? compact.text.length : text.length) / 1048576 > FAN_MB_IN_PLACE) fans = true;
  // (a large schema: compiling it takes seconds, whatever the document -- in place, no Stop)
  if (schemaText.length > 131072) fans = true;
  // (a large document with only refs: in place, as before -- apart, its copy
  // doubled the time of a 54 MB one; a small one apart, its limit below)
  // (refs that multiply -- each $defs entry two $refs to the next, 30 deep --
  // apart too, under a limit: in place a 22 MB document ran on past the
  // page's 2 minutes, and every later command waited behind it)
  if ((!risky && !uniq && !small && !fans) || typeof Worker !== 'function') { self.__jpDocWorker = true; validatedApart = false; return import('./validate-worker.js').then((m) => m.runValidate(schemaText, doc)); }
  validatedApart = true;
  if (validating) validating('validation stopped — a newer one asked'); // (not held by the queue now: two at once shared its worker)
  return new Promise((resolve, reject) => {
    let w = vWorker, t = null, unwait = () => {};
    // (ended -- a timeout, a new load, a failure -- it is let go; done, kept)
    const end = (f, v, keep) => { clearTimeout(t); unwait(); if (w) { if (!keep) { w.terminate(); if (vWorker === w) vWorker = null; } w.onmessage = w.onerror = null; } validating = null; f(v); };
    const noStart = (m) => new Error('the schema validator could not be started — offline? try again once online' + (m ? ` (${m})` : ''));
    validating = (why) => end(reject, new Error(why || 'validation stopped — another document'));
    if (notifyStop) self.postMessage({ validateStoppable: true }); // (the page's Stop: only for one run apart -- in place this worker reads no message till it is done, and Stop did nothing for 51 s; said only to a page that asked: one answer a request, to any other)
    const run = () => {
    w.onmessage = (e) => {
      // (the clock from when it is ready: the validator's own load, slow on a
      // slow link, is no pattern's cost)
      // (each cause its own limit and words: a uniqueItems stopped was blamed on a pattern it had not)
      if (e.data && e.data.ready) {
        if (risky && uniq) t = setTimeout(() => end(reject, new Error(`validation stopped after ${UNIQUE_MS / 1000} s — a "pattern" (one that backtracks) or "uniqueItems" (every pair compared) in the schema is too costly here`)), UNIQUE_MS);
        else if (risky) t = setTimeout(() => end(reject, new Error(`validation stopped after ${VALIDATE_MS / 1000} s — a "pattern" in the schema is too costly on a value here (it backtracks): simplify it`)), VALIDATE_MS);
        else if (uniq) t = setTimeout(() => end(reject, new Error(`validation stopped after ${UNIQUE_MS / 1000} s — "uniqueItems" compares every pair of items, too many here; giving "items" a type (a string, a number) makes it fast`)), UNIQUE_MS);
        // (any other: under the page's own limit, as uniqueItems -- at 30 s, 200 anyOf branches over 1.8M items were stopped 7 s short of "valid")
        else t = setTimeout(() => end(reject, new Error(`validation stopped after ${UNIQUE_MS / 1000} s — the schema takes too long on this document${refs ? ' ("$ref"s or anyOf / oneOf branches that each check the same values again multiply the work)' : ''}`)), UNIQUE_MS);
        return;
      }
      if (e.data && e.data.error) end(reject, new Error(e.data.error), true); else end(resolve, e.data, true);
    };
    w.onerror = (e) => { e.preventDefault(); end(reject, noStart(e.message)); };
    // (past some 500 deep as text: a 900-deep object reached the worker as null -- "Cannot read
    // properties of null", no verdict; JSON.parse there is not bounded so)
    let deep = compact ? (compact.depth || 0) > 500 : false;
    if (!compact) { const st = [[doc, 1]]; while (st.length && !deep) { const [o, d] = st.pop(); if (d > 500) deep = true; else if (o && typeof o === 'object') for (const k in o) { const x = o[k]; if (x && typeof x === 'object') st.push([x, d + 1]); } } }
    // (what JSON has no word for -- 1e400 as Infinity, NaN, -0 -- by a mark of its own: as null, a
    // 1e400 under "type": "number" was an error past 500 deep and valid above)
    if (deep) { const mark = '\u0000n' + Math.random().toString(36).slice(2) + ':'; w.postMessage({ schemaText, mark, docText: JSON.stringify(doc, (k, v) => (typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0)) ? mark + (Object.is(v, -0) ? '-0' : String(v)) : v)) }); } else w.postMessage({ schemaText, doc });
    };
    if (w) run();
    else unwait = lateWorker(new URL('./validate-worker.js', import.meta.url), 20000, (err, got) => {
      if (err) { end(reject, err.message === 'no answer' ? new Error('the schema validator could not be loaded (no answer in 20 s) — try again') : noStart(err.message)); return; } // (it hung for the page's 2 minutes, "worker timeout on validate")
      w = vWorker = got; run();
    });
  });
}
// (numbers past a double's precision are compared as doubles by the
// validator: 9007199254740993 passed maximum 9007199254740992, said valid)
async function validate(schemaText, ag) {
  if (ag !== undefined && ag !== abortGen) throw new Error('validation stopped — another document');
  if (!compact && !root) throw new Error('no document to validate'); // (dropped: New -- null was validated)
  const doc = plainDoc();
  const r = await validateApart(schemaText, doc);
  // (a repeated key: the member the value has -- the last -- as JSONPath and
  // Diff say it; the first was selected, the error about the other)
  const errors = r.errors.map((e) => ({ message: e.message, parts: lastOfDoc(pointerParts(doc, e.path)) }));
  let inexact = false;
  // (digits in a string are no number)
  // (by each number's digits, the document's and the schema's: 16 integer digits alone missed 1.0000000000000001, 9.007199254740993e15 and the schema's own)
  try { const t = compact ? flat() : null; inexact = !!r.inexactSchema || (r.numeric !== false && inexactNumberIn(t)); /* (the schema's: read by the validator, past its comments -- a number in a // comment was noted) */ } catch { /* (no text at hand: not said) */ }
  // (a repeated key: the validator reads an object as JSON.parse does, its last member -- a first "a": 2 against "type": "string" said valid unsaid)
  let repeated = false;
  if (compact) repeated = !!(compact.dups && compact.dups.length);
  else { const st = [root]; while (st.length && !repeated) { const n = st.pop(); if (!n || !n.children) continue; if (n.type === 'object') { const ks = new Set(); for (const m of n.children) { const k = m.key ?? ''; if (ks.has(k)) { repeated = true; break; } ks.add(k); st.push(m.node); } } else for (const c of n.children) st.push(c); } }
  return { valid: r.valid, errors, total: r.total, inexact, repeated, formats: r.formats, proto: r.proto, nullable: r.nullable, unknown: r.unknown, unknownMore: r.unknownMore, dyn: r.dyn, capped: r.capped, unchecked: r.unchecked }; // (each note's flag passed on: dyn was made and dropped here)
}

// One message at a time, in order: a command waiting on something (a file's
// bytes, a fetch, YAML pieces in the helpers) holds the next one back, so
// every command answers about the document the ones before it left.
let queue = Promise.resolve();
// (the helpers' messages are not commands: taken at once, out of the queue)
self.onmessage = (e) => {
  if (e.data.cmd === 'helpers') { setHelpers(e.data.ports); return; }
  if (e.data.cmd === 'helperFailed') { helperFailed(e.data.index); return; }
  // (out of the queue: answered while a command runs -- the page's check
  // that this worker is alive, and a new load cancelling a fetch)
  if (e.data.cmd === 'ping') { send({ id: e.data.id, pong: true }); return; }
  if (e.data.cmd === 'abortFetch') { fetchGen++; fetchWhy = e.data.why; if (fetching) { fetching.why = e.data.why; fetching.abort(); } return; }
  if (e.data.cmd === 'abortValidate') { abortGen++; if (!e.data.why) diffGen++; if (validating) validating(e.data.why); return; } // (why: Stop pressed -- else a new document)
  if (e.data.cmd === 'diff') e.data.dg = diffGen; // (a Diff running: a new load ends it at its next step -- 90 MB held the file opened over it 14 s)
  if (e.data.cmd === 'load') e.data.fg = fetchGen; // (one not yet begun -- behind this worker's own start -- stopped too: Stop did nothing, the address was fetched after it)
  if (e.data.cmd === 'validate') e.data.ag = abortGen; // (a validation running: a new load ends it, not waits it out)
  // (New: the document let go -- a 100 MB one stayed held, 300 MB, until the
  // next load. In the queue: out of it, a load still running set it again)
  if (e.data.cmd === 'drop') { queue = queue.then(() => { compact = null; root = null; text = ''; ysrc = null; ylast = null; dropCaches(); }); return; }
  // (a last match on an empty text: the browser holds the text of the last one that matched -- RegExp.$_ --, a whole document
  // read to see whether it is JSON Lines: 65 MB held past New, until another one matched)
  queue = queue.then(() => handle(e)).then(() => { /^/.test(''); });
};
const handle = async (e) => {
  const { id, cmd } = e.data;
  await wasmReady;
  try {
    if (cmd === 'parse') {
      if (e.data.text.length > MAX_TEXT) { send({ id, error: tooLarge(e.data.text.length) }); return; }
      if (e.data.yaml) { send({ id, ...(await yamlResult(e.data.text)) }); return; }
      // CSV: converted to JSON text here, which is then the document (its
      // text goes back with the tree)
      const y = await convertIn(e.data, e.data.text);
      const runs = wasmParse.runs, t0 = performance.now();
      const res = parseResult(y ? y.text : e.data.text);
      const wasm = wasmParse.runs > runs;
      send({ id, ...(y ? { text: y.text, from: y.from, dropped: y.dropped } : null), ...res, parser: wasm ? 'wasm' : 'js', parseMs: Math.round(performance.now() - t0), parseSteps: wasm ? wasmParse.steps : null });
    } else if (cmd === 'load') {
      // a dropped file or a URL, read here as bytes: the parser takes them as
      // they are (no decode on the page, no encode here), and the text, decoded
      // once, goes back with the tree
      const t0 = performance.now();
      fetchCharset = null; fetchType = ''; fetchFinal = null;
      let bytes = e.data.file ? await fileBytes(e.data.file) : e.data.fg === fetchGen ? await fetchBytes(e.data.url) : (() => { throw new Error(fetchWhy || 'cancelled: another document was opened'); })();
      // (JSON Lines by its name or type: application/x-ndjson, a .jsonl served as JSON)
      const lname = e.data.file ? e.data.file.name : (() => { try { return new URL(e.data.url).pathname; } catch { return ''; } })();
      e.data.jsonlHint = /\.(jsonl|ndjson)(\.gz)?$/i.test(lname) || /ndjson|jsonl|json-seq/.test(e.data.file ? e.data.file.type || '' : fetchType); // (a dropped file's type too)
      if (/json/.test(fetchType)) e.data.sniff = false; // (served as JSON: JSON, broken or not)
      const sent = bytes.length;
      // (a binary file -- an image, an archive -- said as that: read as
      // windows-1252 it offered "Download saves it as UTF-8" over a PNG)
      { const kind = binaryKind(bytes); if (kind) { send({ id, error: `not a text file — it looks like ${kind}, not JSON${officeHint(kind)}` }); return; } }
      // (a gzip file -- x.json.gz, or served as application/gzip: read as
      // its bytes it was Windows-1252 noise; a Content-Encoding gzip the
      // browser already undid)
      if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
        bytes = await gunzip(bytes);
        // (what it held checked too: a gzip of a PNG, or of a gzip, was noise)
        if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) { send({ id, error: 'not a text file — it is a gzip file inside a gzip file; unpack it once first' }); return; }
        const kind = binaryKind(bytes); if (kind) { send({ id, error: `not a text file — unpacked, it looks like ${kind}, not JSON` }); return; }
      }
      let { text: t, utf8, encoding, badBytes, bom, maybe, notNamed } = utf8Text(bytes, fetchCharset);
      if (t.length > MAX_TEXT) { send({ id, error: tooLarge(t.length) }); return; }
      // (an address that answers with nothing, 204 or 0 bytes: an empty document took the place of the one open, and nothing said why.
      // A gzip of nothing and a byte order mark alone too, and empty JSON Lines: those opened as "0 nodes · 1 problem".
      // Empty YAML is null, an empty table [], by its name or its type: those open)
      // (and spaces or line breaks alone: a script's echo of nothing is one line break)
      if (!e.data.file && !/\S/.test(t) && !e.data.yaml && !e.data.csv && !/yaml|csv|tab-separated/i.test(fetchType)) { send({ id, error: sent ? 'the document at this address is empty' : 'the server answered with nothing: no document at this address, or an empty one' }); return; }
      // (a web page -- a login, an error page served 200 -- said as one: it opened as "0 nodes · 2 problems")
      if (!e.data.file && (/^(text\/html|application\/xhtml\+xml)$/.test(fetchType) ? /^\s*</.test(t.slice(0, 1024)) : !e.data.yaml && !/yaml/i.test(fetchType) && /^\s*<(!doctype html|html[\s>])/i.test(t.slice(0, 1024)))) /* (an error page served as application/json too: by its own first tag) */ { send({ id, error: `the server sent a web page${fetchType ? ` (${fetchType})` : ''}, not JSON — the address may need a sign-in, or lead to a page about the file rather than the file` }); return; }
      // (bytes no encoding reads as text -- random, or a format with no known
      // signature: control characters throughout. Read as windows-1252 they
      // were "0 nodes", and Download offered to save them as UTF-8)
      // (read as UTF-8 with bad bytes too: 4 KB of random bytes opened as "875 bad bytes shown as �", 0 nodes)
      // (not after a UTF-8 BOM: the writer said text -- a Latin-1 TSV behind one was refused)
      // (UTF-8 only when a tenth of its start is bad bytes: one bad byte in a Japanese JSON text sequence, a CSV with \v, form-feed JSON Lines would pass looksRandom)
      if ((encoding === 'windows-1252' || (encoding === 'utf-8' && !bom && (t.slice(0, 4096).match(/\uFFFD/g) || []).length * 10 > Math.min(t.length, 4096))) && looksRandom(t)) { send({ id, error: 'not a text file — its bytes are not text in any encoding read here' }); return; }
      // (YAML by the type a server gave -- a path with no extension -- or, for
      // a name that says nothing, by its text, as a paste is)
      // (+yaml: application/vnd.foo+yaml, RFC 9512's suffix)
      const yaml = e.data.yaml || (!e.data.csv && (/^(application|text)\/((x-)?yaml|[\w.-]+\+yaml)$/.test(fetchType) || (e.data.sniff && sniffYaml(t))));  /* (a JSON text sequence's record mark first: JSON, not YAML) */
      if (yaml) t = t.replace(/^(\ufeff?)\u001e+\ufeff?/, '$1'); // (a record mark before YAML: dropped, as before JSON -- the reader kept it in the first key, "<U+001E>a")
      if (yaml) { send({ id, text: t, encoding, badBytes, bom, ...(maybe ? { maybe } : null), ...(notNamed ? { notNamed } : null), ...(fetchFinal ? { finalUrl: fetchFinal } : null) /* (as JSON's: a link redirected to a local address showed its YAML unasked, under the first host's name) */, ...(await yamlResult(t)), readMs: Math.round(performance.now() - t0) }); return; }
      // a CSV file: its JSON text is the document (no bytes of it to hand the parser)
      // (and a table, by its text, as a paste's)
      // (only for a path that says nothing of its kind: a .json served as text/csv is JSON)
      const asCsv = !e.data.csv && e.data.sniff && (/^text\/(csv|tab-separated-values)$/.test(fetchType) ? !(startsAsJson(t) && jsonish(t)) && (fetchType.endsWith('values') ? '\t' : true) : looksLikeCsv(t)); // (| not sniffed here: a .txt of shell lines, a log, a markdown table read as tables) (the delimiter last: '\t' && x was x, the tab lost)
      const y = await convertIn(asCsv ? { ...e.data, csv: asCsv, csvPipe: /^text\/csv$/.test(fetchType) } : { ...e.data, ...(e.data.csv && startsAsJson(t) && jsonish(t) ? { csv: false } : null), jsonl: e.data.sniff || e.data.jsonlHint || (e.data.csv && startsAsJson(t)), csvPipe: true } /* (a .csv of JSON lines: lines, as a .txt) */, t); // (a .csv whose text is JSON: JSON, as a fetch's -- it became [] of no rows)
      if (y) { t = y.text; utf8 = null; }
      const runs = wasmParse.runs, t1 = performance.now();
      const res = parseResult(t, { utf8 });
      const wasm = wasmParse.runs > runs;
      send({ id, text: t, encoding, badBytes, bom, ...(maybe ? { maybe } : null), ...(notNamed ? { notNamed } : null), ...(y ? { from: y.from } : null), ...(fetchFinal ? { finalUrl: fetchFinal } : null), ...res, parser: wasm ? 'wasm' : 'js', readMs: Math.round(t1 - t0), parseMs: Math.round(performance.now() - t1), parseSteps: wasm ? wasmParse.steps : null });
    } else if (cmd === 'edit') {
      // the editor's changes against the text held here: applied back to front
      // (positions are in the base text), then parsed. A base or result length
      // that does not match means the two copies differ: 'stale', and the
      // caller sends the whole text instead.
      const { base, len, changes } = e.data;
      const t0 = performance.now();
      if (len > MAX_TEXT) { send({ id, error: tooLarge(len) }); return; }
      if (e.data.ver !== undefined && e.data.ver !== ver) { send({ id, stale: true }); return; }
      if (ysrc !== null) {
        // YAML: the changes to its text; then only the top-level entries they
        // touch converted (yamlEdit), or, when it cannot, the whole text
        if (ysrc.length !== base) { send({ id, stale: true }); return; }
        let y = ysrc, lo = Infinity, hi = -1;
        // (in one pass, as the JSON text's below: each change copied the whole text, Replace all in 240 KB of rows took 4.5 s)
        if (changes.length > 1 && changes.every(([from, to], i) => from <= to && (!i || from >= changes[i - 1][1]))) {
          const parts = []; let at = 0;
          for (const [from, to, ins] of changes) { parts.push(y.slice(at, from), ins); at = to; }
          parts.push(y.slice(at)); y = parts.join('');
          lo = changes[0][0]; hi = changes[changes.length - 1][1];
        } else for (let i = changes.length - 1; i >= 0; i--) {
          const [from, to, ins] = changes[i];
          y = y.slice(0, from) + ins + y.slice(to);
          lo = Math.min(lo, from); hi = Math.max(hi, to);
        }
        if (y.length !== len) { send({ id, stale: true }); return; }
        const t1 = performance.now();
        const Y = await loadYaml();
        // (a conversion that throws -- too large, nested too deeply: the text
        // held is the edited one, with no value -- unconvertible -- so no
        // query or export answers from the text before it, and the next edit
        // converts the whole text)
        let part, r, t2;
        try {
          part = ylast && changes.length ? yamlEdit(Y, ylast, ysrc, y, lo, hi, MAX_TEXT) : null;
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
          t2 = performance.now(); r = await yamlResult(y, part ?? undefined, res);
        } catch (err) { t2 = performance.now(); r = unconvertible(y, err.message); }
        send({ id, ...r, yamlSpliced: !!part, editMs: { text: Math.round(t1 - t0), splice: Math.round(t2 - t1), reply: Math.round(performance.now() - t2) } });
        return;
      }
      if (text.length !== base) { send({ id, stale: true }); return; }
      // as pieces: no copy of the whole text (a parse reads a window of it)
      let t = typeof text === 'string' ? PieceText.of(text) : text;
      if (t.bytes === undefined && compact && compact.text === text) t.bytes = compact.bytes; // (counted when it was read)
      // (in one pass: a change at a time copied the piece list per change, Replace all on 100k matches 118 s)
      const many = changes.length > 1 ? t.editMany(changes) : null;
      if (many) t = many;
      else for (let i = changes.length - 1; i >= 0; i--) {
        const [from, to, ins] = changes[i];
        t = t.edit(from, to, ins);
      }
      if (t.pieces > MAX_PIECES) t = t.toString();
      if (t.length !== len) { send({ id, stale: true }); return; }
      // re-parse only the container around the changes, into a tree with
      // errors or not, its new text valid or not (its own recovery)
      const t1 = performance.now();
      const spliced = compact && changes.length ? editCompact(compact, t, changes[0][0], changes[changes.length - 1][1]) : null;
      const t2 = performance.now();
      // the worker's ms (the perf probe prints them): text, splice, the rest
      const ms = () => ({ text: Math.round(t1 - t0), splice: Math.round(t2 - t1), reply: Math.round(performance.now() - t2) });
      if (spliced === INVALID) { const r = parseResult(t, { invalid: true }); send({ id, ...r, editMs: ms() }); return; }
      if (spliced) { const r = takeCompact(spliced); send({ id, spliced: true, ...r, editMs: ms() }); return; }
      const r = parseResult(t);
      send({ id, ...r, editMs: ms() });
    } else if (cmd === 'parseShare') {
      const info = {}, t0 = await decodeShare(e.data.payload, MAX_TEXT, info);
      // (a document with a BOM: read without it, said as a file's is -- kept for Download)
      const bom = t0.charCodeAt(0) === 0xfeff, t = bom ? t0.slice(1) : t0;
      if (t.length > MAX_TEXT) { send({ id, error: tooLarge(t.length) }); return; }
      send({ id, text: t, ...(e.data.kind === 'yaml' ? await yamlResult(t) : parseResult(t)), ...(bom ? { bom: true } : {}), ...(info.badBytes ? { badBytes: info.badBytes } : {}), ...(info.unchecked ? { unchecked: true } : {}) });
    } else if (cmd === 'children') {
      const { parts, from, count } = e.data;
      send({ id, ...(compact ? childrenWindowC(compact, parts, from, count) : childrenWindow(root, parts, from, count)) });
    } else if (cmd === 'heroParts') {
      // (a link's "a.0.b": each dotted number a key where the document has an
      // object there -- here, in one walk: one ask a part from the page took 80 s for 700)
      const out = compact ? heroWalkC(compact, e.data.parts, e.data.dotted) : heroWalk(root, e.data.parts, e.data.dotted);
      send({ id, parts: out });
    } else if (cmd === 'locate') {
      send({ id, loc: compact ? locateC(compact, e.data.parts) : locate(root, e.data.parts) });
    } else if (cmd === 'locateAll') {
      send({ id, locs: compact ? locateAllC(compact, e.data.items) : locateAll(root, e.data.items) });
    } else if (cmd === 'atOffset') {
      send({ id, hit: compact ? atOffsetC(compact, e.data.offset) : atOffset(root, e.data.offset) });
    } else if (cmd === 'search') {
      // the compact tree is searched in place (searchC: no object view of it)
      const cap = e.data.cap ?? 500;
      const matches = compact ? (flat(), searchC(compact, e.data.query, { cap })) : root ? searchTree(root, e.data.query, { cap }) : [];
      send({ id, total: matches.total ?? matches.length, matches: matches.map((m) => ({ parts: m.path, kind: m.kind, score: m.score, preview: m.preview })) });
    } else if (cmd === 'format' && ysrc !== null) {
      // YAML: written again by the yaml library -- its comments kept -- and
      // held as the new YAML text (Minify is JSON's)
      if (e.data.minify) { send({ id, error: 'Minify is for JSON: export the document as JSON to minify it' }); return; }
      if (ysrc.length > YAML_FORMAT_MAX) { send({ id, error: `Format of YAML is for documents up to ${YAML_FORMAT_MAX / 1048576} MB — this one would take about ${Math.round(ysrc.length / 1048576 * 1.7)} s and more memory than a tab may have; export it as JSON to format it` }); return; }
      // (checked against the document's own conversion, held; its own the new document's)
      const f = formatYamlConverted(await loadYaml(), ysrc, e.data.indent ?? 2, ylast, MAX_TEXT);
      if (onlyEnds(ysrc, f.text)) { send({ id, text: f.text, same: true }); return; }
      send({ id, text: f.text, ...(await yamlResult(f.text, f.converted)) });
    } else if (cmd === 'format') {
      const opts = { minify: !!e.data.minify, indent: e.data.indent ?? 2 };
      // { diff: true } (the editor holds the text): only what changed goes
      // back -- [from, to) of the old text and its replacement -- when that is
      // under half the text (a formatted document with a few edits)
      const old = flat(); // (and compact.text: Format reads it all)
      // (its final line end kept, as the text has it -- the file's, the editor's: a Format of
      // a formatted file "changed" it, its newline gone from Download; one deleted stays off)
      const nl = old != null && /[\r\n]$/.test(old) ? '\n' : '';
      const reply = (out, res) => {
        if (e.data.diff && old != null) {
          const [p, s] = commonEnds(old, out);
          if (out.length - p - s < out.length / 2) { send({ id, mid: out.slice(p, out.length - s), from: p, to: old.length - s, base: old.length, len: out.length, ...res }); return; }
        }
        send({ id, text: out, ...res });
      };
      // (formatted, a text past MAX_TEXT -- or past the longest string a JS
      // engine makes, deep nesting's indents -- is refused, the document kept)
      const big = (n) => send({ id, error: n === Infinity ? `formatted, the document would be longer than a browser holds in one text; the limit is ${MAX_TEXT / 1048576} MB` : `formatted, ${tooLarge(n).replace(/^document is/, 'the document would be')}` });
      const tried = (f) => { try { return f(); } catch (err) { if (err instanceof RangeError || (err && err.name === 'InternalError') || /string length|string longer|too long/i.test(err && err.message)) return null; /* (Firefox's name for its stack, or its room, run out) */ throw err; } };
      // (a recovered tree with an error in it: written out, the values the
      // errors cut short are lost -- [1, 2,, 3] as [1,2,,] -- refused)
      if (compact && compact.errors && !compact.ok) { send({ id, error: 'fix the syntax errors before formatting' }); return; }
      if (compact && compact.errors) {
        // a recovered tree of warnings only (its repeated keys): written
        // from its view, as format() writes parse()'s tree, and parsed back
        const f0 = tried(() => format(R(), opts)), out = f0 === null ? null : f0 + nl;
        if (out === null || out.length > MAX_TEXT) { big(out ? out.length : Infinity); return; }
        if (onlyEnds(old, out)) { send({ id, text: out, same: true }); return; }
        reply(out, parseResult(out));
        return;
      }
      if (compact) {
        // written from the typed arrays, with the new tree built while writing
        const t0 = performance.now(), runs = wasmFormat.runs;
        const fc = tried(() => formatFast(compact, opts)); // (the module, else formatCompact)
        if (fc === null || fc.text.length > MAX_TEXT) { big(fc ? fc.text.length : Infinity); return; }
        // which formatter ran and its ms (the perf probe prints them)
        const formatter = wasmFormat.runs > runs ? 'wasm' : 'js', formatMs = Math.round(performance.now() - t0);
        if (onlyEnds(old, fc.text + nl)) { send({ id, text: fc.text + nl, same: true }); return; }
        if (nl) fc.compact.text = fc.text + nl; // (whitespace after the value: no offset moves)
        reply(fc.compact.text, { ...takeCompact(fc.compact), formatter, formatMs, formatSteps: formatter === 'wasm' ? wasmFormat.steps : null });
        return;
      }
      if (!root) { send({ id, error: 'no document' }); return; }
      // the formatted tree comes from the formatter itself (no re-parse of
      // its output); a tree it declines (an error node) is re-parsed instead
      const fp = tried(() => formatParsed(root, opts) || false);
      if (fp === null || (fp && fp.text.length > MAX_TEXT)) { big(fp ? fp.text.length : Infinity); return; }
      if (!fp) {
        const f0 = tried(() => format(root, opts)), out = f0 === null ? null : f0 + nl;
        if (out === null || out.length > MAX_TEXT) { big(out ? out.length : Infinity); return; }
        if (onlyEnds(old, out)) { send({ id, text: out, same: true }); return; }
        reply(out, parseResult(out)); return;
      }
      if (onlyEnds(old, fp.text + nl)) { send({ id, text: fp.text + nl, same: true }); return; }
      root = fp.root; text = fp.text + nl;
      reply(text, { ok: fp.ok, errors: fp.errors, stats: nl ? { ...fp.stats, bytes: fp.stats.bytes + 1 } : fp.stats, root: descOf(fp.root) });
    } else if (cmd === 'share') {
      // (the page's text when it is not the one held: the file's own line ends)
      send({ id, payload: await encodeShare(e.data.text ?? ysrc ?? flat(), SHARE_HARD_CAP), kind: ysrc !== null ? 'yaml' : 'json' });
    } else if (cmd === 'inspect') {
      const node = resolve(e.data.parts);
      const value = primitiveValue(node), preview = detectKind(value);
      // (a long string with no preview cut here: a 30 MB one was sent whole, the page stringified it to show 299 characters -- 284 ms still)
      const cut = !e.data.whole && typeof value === 'string' && value.length > 4096 && (!preview || preview.kind === 'none');
      send({ id, desc: descOf(node), value: cut ? cutText(value, 4095) + '…' : value, preview });
    } else if (cmd === 'schema') {
      const node = resolve(e.data.parts, { all: true });
      const top = !e.data.parts.length, of = top ? R() : node;
      const schema = e.data.whole ? (top ? inferDocumentSchema(of) : inferSchema(of)) : inferWithin(SCHEMA_MAX, of, top);
      if (!schema) { send({ id, error: `the schema is over ${SCHEMA_MAX / 1024} KB — too large to show here (it lists every member, and nests as deep as the document); Tools → Schema, Download schema saves it` }); return; }
      // (written here: 1000 levels of data are some 3000 of schema, past
      // JSON.stringify's stack -- an error said, not a RangeError in the page)
      let text;
      try { text = JSON.stringify(schema, null, 2); if (text.length > (e.data.whole ? MAX_TEXT : SCHEMA_MAX)) text = JSON.stringify(schema); text = jsonShown(text); /* (a key's U+202E or U+200B as \u escapes, as jq's output and the paths: raw, "x\u202ey" read backwards) */ } catch (err) { if (!(err instanceof RangeError || (err && err.name === 'InternalError'))) throw err; send({ id, error: 'the schema nests too deeply to write out' }); return; } // (too large indented -- 300 levels: 1.4 MB of spaces for 16 KB -- written on one line)
      if (text.length > (e.data.whole ? MAX_TEXT : SCHEMA_MAX)) { send({ id, error: `the schema is ${(text.length / 1048576).toFixed(1)} MB${e.data.whole ? '' : ' or more'} — too large to show here (it lists every member, and nests as deep as the document)${e.data.whole ? '' : '; Tools → Schema, Download schema saves it'}` }); return; } // (its size on one line, the download's indented: "or more")
      send({ id, text });
    } else if (cmd === 'census') {
      send({ id, census: relatedValues(R(), e.data.parts) });
    } else if (cmd === 'lastParts') {
      send({ id, parts: lastOfDoc(e.data.parts) }); // (a link's path: a repeated key as JSON reads it, the last)
    } else if (cmd === 'nodeJson') {
      // one value as JSON (a YAML document's under an alias: its YAML range is
      // the alias's "*b", what Copy gave)
      let t = null;
      if (compact) { const s = flat(); const nid = resolveC(compact, e.data.parts); if (nid >= 0) {
        const a = startC(compact, nid);
        t = s.slice(a, endC(compact, nid));
        // (its lines out-dented by its line's indent: it kept its place in the
        // whole, "{\n    \"x\": 1\n  }")
        const ls = s.lastIndexOf('\n', a - 1) + 1, ind = /^[ \t]*/.exec(s.slice(ls, a))[0];
        if (ind && t.includes('\n')) t = t.split('\n' + ind).join('\n');
      } }
      // (e.data.check: the YAML text Copy would give -- read alone, is it this
      // value? An alias, a merge, a tag above it read otherwise; past 1 MB not
      // read again, taken as it is)
      let same = false;
      if (t != null && typeof e.data.check === 'string' && e.data.check.length <= 1048576) {
        try {
          const y = yamlDocument(await loadYaml(), e.data.check, MAX_TEXT, { minSpan: 0 });
          // (a repeated key, a .inf: the same YAML read alone, the same JSON --
          // not a reason for JSON; an alias out of it, a merge, a syntax error is)
          const fine = (x) => x.severity === 'warning' || /^(?:Map keys must be unique|\.(?:inf|nan)\b|[-+]?\.(?:inf|nan)\b.* has no JSON form)/i.test(x.message);
          same = y.errors.every(fine) && y.documents === 1 && JSON.stringify(JSON.parse(y.text)) === JSON.stringify(JSON.parse(t));
        } catch { same = false; }
      } else if (typeof e.data.check === 'string') same = !/[*!]|<</.test(e.data.check); // (past 1 MB not read again: as it is only with no alias, tag or merge in it -- "same" let a 1.2 MB value's "*a" through)
      send({ id, text: t, same });
    } else if (cmd === 'json') {
      // the document as JSON text (a YAML document: what it converts to)
      // (a YAML document's: what the JSON leaves out or joins, said with "saved as" -- several documents one array, comments dropped)
      let about = {};
      if (ysrc !== null) { let comments = false; if (e.data.notes && /(?:^|[ \t])#/m.test(ysrc)) { const Y = await loadYaml(); let prev = ''; for (const t of new Y.Lexer().lex(ysrc)) { if (t[0] === '#' && prev !== '\x1f') { comments = true; break; } prev = t; } } /* (asked by Export only -- jq's reads did it too; a '#' after a space or at a line's start only -- a URL's lexed 10 MB, 3.3 s; a block scalar's line, after the scalar mark, no comment) */ about = { documents: ylast?.documents ?? 1, comments };
        // (what a YAML 1.1 tool reads otherwise -- "enabled: yes" -- and a !!binary: read from the text as it is now,
        // converted again only where a plain scalar may be one -- a line's "yes", "0644", "1_000", "22:30" -- or a !!binary is)
        // (from the load's conversion while the text is the loaded one -- converted again, 8 MB on the library's path took 6.4 s; edited, again up to 4 MB)
        if (e.data.notes && (MAY11.test(ysrc) || ysrc.includes('!!binary'))) { try { const c = ylast && ysrc === ysrcLoaded && ylast.y11 !== undefined ? ylast : ysrc.length <= 4 << 20 ? yamlDocument(await loadYaml(), ysrc, MAX_TEXT, { minSpan: Infinity }) : null; if (c) { about.y11 = c.y11 ?? null; about.binary = !!c.binary; } } catch { /* (not said) */ } } }
      send({ id, text: flat(), ...about });
    } else if (cmd === 'yamlClean') {
      // (the hint's "reads as YAML" proven: a first line alone hinted `items: [], other: {}` and JSON's tail, which as YAML had problems)
      let ok = false; try { ok = !yamlDocument(await loadYaml(), e.data.text, MAX_TEXT).errors.some((x) => x.severity !== 'warning' && !/keys must be unique/i.test(x.message)); /* (a repeated key: YAML still, opened with it listed) */ } catch { ok = false; }
      send({ id, ok });
    } else if (cmd === 'yaml') {
      const text = compact ? (flat(), jsonToYamlC(compact)) : jsonToYaml(R());
      // (deep: read back as a file of it opens -- the page's "past 800 levels" guess said nothing for 790 objects
      // deep, which never opened, and "will not open" for 801 lists, which did; below 500 none fails)
      // (past the size limit it is not read back: 270 MB of it, from 1 MB 900 lists deep, took 20 s, to be told as too deep)
      let reopens = text.length <= MAX_TEXT;
      if (reopens && (e.data.depth || 0) > 500) { try { yamlDocument(await loadYaml(), text, MAX_TEXT); } catch { reopens = false; } }
      send({ id, text, reopens, over: text.length > MAX_TEXT });
    } else if (cmd === 'csv') {
      defusedCount.n = 0; dupCount.n = 0; jsonTextCount.n = 0; missingCount.n = 0; sharedCount.n = 0; sheetCount.n = 0;
      const text = compact ? (flat(), csvC(compact, resolveC(compact, e.data.parts))) : toCSV(resolve(e.data.parts, { all: true }));
      send({ id, text, defused: defusedCount.n, dups: dupCount.n, jsonText: jsonTextCount.n, missing: missingCount.n, shared: sharedCount.n, sheet: sheetCount.n });
    } else if (cmd === 'table') {
      const { parts, from, count } = e.data;
      send({ id, ...(compact ? tableWindowC(compact, parts, from, count) : tableWindow(root, parts, from, count)) });
    } else if (cmd === 'validate') {
      notifyStop = !!e.data.notifyStop;
      // (apart, not awaited here: a backtracking pattern held every edit and a Diff 30 s behind it, "validating…";
      // the document it reads was copied to it -- its errors marked stale by the page if the text changed since)
      validatedApart = false;
      const p = validate(e.data.schemaText, e.data.ag);
      if (validatedApart) { p.then((r) => send({ id, ...r }), (err) => send({ id, error: String(err && err.message || err) })); return; }
      send({ id, ...(await p) });
    } else if (cmd === 'jsonpath') {
      // (the first 1000, each a short preview -- not its value: the page shows
      // a line of each, and $ alone is the whole document)
      const matches = jsonPath(plainDoc(true), e.data.expr, { cap: 1000 });
      // (parts: the node each names, a repeated key's last -- the value shown;
      // the preview is the text -- -0, 1.50 and 1e2000 as written; a YAML
      // document's, its JSON's, which holds them so: its value, as JSON, had
      // 1e400 as 401 digits, -0 as 0, 1.0 as 1)
      const out = matches.map((m) => {
        const parts = lastOfDoc(m.parts);
        return { path: m.path, parts, preview: writtenPreview(resolve(parts)) || previewJSON(m.value) };
      });
      send({ id, matches: out, total: matches.length, more: !!matches.more, ...(matches.badRegex != null ? { badRegex: matches.badRegex } : {}) });
    } else if (cmd === 'diff') {
      // the second document: YAML (a .yaml/.yml file, or a text that reads as
      // YAML) through its JSON; a valid JSON one through the fast parser and
      // straight to a plain value (plainC); one with errors through parse()'s recovery
      let otherLines, otherPlain, otherOk = true, otherWhy = '', otherDup = null, otherDupUnnamed = false, otherGuess = false, otherAs = ''; // (otherAs: the second document read as other than JSON -- said: a CSV or JSON Lines paste was compared as its array, unsaid) // (otherDup: a key it repeats -- its last value compared, said)
      // (a picked file: read here, as a load reads one)
      // (a .gz unpacked, as opening it does: its bytes were compared, "1 change")
      let otherBytes = e.data.otherFile ? await fileBytes(e.data.otherFile) : null;
      if (otherBytes && otherBytes.length >= 2 && otherBytes[0] === 0x1f && otherBytes[1] === 0x8b) otherBytes = await gunzip(otherBytes);
      if (otherBytes) { const kind = binaryKind(otherBytes); if (kind) { send({ id, error: `the other file is not text — it looks like ${kind}${officeHint(kind)}` }); return; } }
      let otherText = e.data.otherText, otherEnc = null; // (otherEnc: a file that is not UTF-8, or not all of it, said as an opened one's is -- a Windows-1252 one was compared with no word, a bad byte listed as "�")
      if (otherBytes) { const r = utf8Text(otherBytes); otherText = r.text; if (r.encoding) otherEnc = { encoding: r.encoding, badBytes: r.badBytes || 0, maybe: r.maybe }; }
      otherBytes = null;
      if (otherText.length > MAX_TEXT) { send({ id, error: tooLarge(otherText.length) }); return; }
      const otherName = e.data.otherFile ? e.data.otherFile.name.replace(/\.gz$/i, '') : '';
      // (a file by its name, and one whose name says nothing by its text, as opening it reads it: y.txt of YAML against itself was "a problem")
      if (e.data.otherFile ? isYamlName(otherName) || (!/\.(json|jsonc|json5|geojson|jsonl|ndjson)$/i.test(otherName) && !csvDelimiterOfName(otherName) && sniffYaml(otherText)) : sniffYaml(otherText)) { // (sniffYaml, as opening asks: a table with a "disk: low" cell, a JSON text sequence were YAML here only)
        otherText = otherText.replace(/^(\ufeff?)\u001e+\ufeff?/, '$1');
        const y = yamlDocument(await loadYaml(), otherText, MAX_TEXT);
        // (its documents as one array, said -- as opening such a file says: "~ $: {3} → [2]" read as a changed type)
        otherAs = y.documents > 1 ? `YAML (${y.documents} documents, as one array)` : 'YAML'; otherPlain = plainC(parseFast(y.text), 0, true); const bad = y.errors.filter((x) => x.severity === 'error'); otherOk = bad.every((x) => YAML_VALUE_ERR.test(String(x.message))); if (!otherOk) otherWhy = (bad.find((x) => !YAML_VALUE_ERR.test(String(x.message))) || {}).message || ''; else { otherDupUnnamed = bad.some((x) => /^Map keys must be unique/.test(x.message)); otherGuess = bad.some((x) => !/^Map keys must be unique/.test(x.message)); } /* (a repeated key said as a JSON one's -- the converter names no key) */ // (a .inf, a repeated key: compared as read, said -- the first document's are)
      } else {
        // (JSON Lines and CSV read as a load reads them: a file against
        // itself said "1 change ~ $: [2] → {1}")
        const oname = otherName; // (a .csv as CSV, as opening it reads it, whatever it holds)
        // (a file named JSON read as JSON, and a .csv of JSON as JSON Lines, as opening it does: a .json of "a,b" lines was compared as CSV, one opened shows its problems)
        const jsonName = /\.(json|geojson|jsonc|json5)$/i.test(oname), csvName = csvDelimiterOfName(oname) !== null && !(startsAsJson(otherText) && jsonish(otherText));
        // (jsonlHint, csvPipe: a .jsonl of one line, a .csv of a|b, as opening them)
        const conv = await convertIn({ jsonl: !jsonName, jsonlHint: /\.(jsonl|ndjson)$/i.test(oname) || /ndjson|jsonl|json-seq/.test((e.data.otherFile && e.data.otherFile.type) || ''), csvPipe: csvName, csv: jsonName ? false : csvName ? csvDelimiterOfName(oname) : csvDelimiterOfName(oname) === null && !startsAsJson(otherText) && looksLikeCsv(otherText) }, otherText);
        const ot = conv ? conv.text : otherText; if (conv && conv.from) otherAs = conv.from.kind;
        if (otherAs === 'JSON Lines' && otherText.length < (1 << 20)) otherLines = ot; // (by the text's own size, as the button is offered: with a comma a line, 990 KB of short lines was past it and repaired as one text -- 32 s for 1, the line after a cut one gone; one a line, as Repair of a JSON Lines document takes them)
        try { const oc = parseFast(ot); otherPlain = plainC(oc, 0, true); if (oc.dups && oc.dups.length) otherDup = oc.dups[0][1]; }
        catch (err) {
          if (err !== BAIL) throw err;
          const other = parse(ot);
          otherPlain = toPlain(other.root, true); otherOk = other.ok;
          { const d = other.errors.find((x) => /^duplicate key "/.test(x.message)); if (d) otherDup = d.message.slice(15, -1); }
          // (its first error named: one nested too deep was "syntax errors")
          if (!otherOk) { const first = other.errors.find((x) => x.severity === 'error'); otherWhy = first ? `${first.message} (line ${first.line || '?'})` : ''; }
        }
      }
      // each change's values as previews (a removed subtree is not posted whole)
      // (the second document read by the fast path has no depth cap: 5000 deep
      // overflowed the diff, said as "one of the documents" -- this one is
      // capped at 1000 by its parse, so the second is named, as the slow path names it)
      const tooDeep = (v) => { const st = [[v, 1]]; while (st.length) { const [x, d] = st.pop(); if (d > 1000) return true; if (x && typeof x === 'object') for (const y of Array.isArray(x) ? x : Object.values(x)) if (y && typeof y === 'object') st.push([y, d + 1]); } return false; };
      if (otherOk && tooDeep(otherPlain)) { /* (one that failed already: its parser's message, with its line, stands) */ send({ id, changes: [], more: false, positional: false, otherOk: false, otherWhy: 'nesting deeper than 1000 levels', otherDup: null, otherDupUnnamed: false, otherGuess: false }); return; }
      // (a moment for the messages waiting: another document asked for meanwhile, this one's Diff is not gone on with)
      const goOn = async () => { await new Promise((r) => { setTimeout(r, 0); }); if (e.data.dg !== diffGen) throw new Error('the diff was stopped — another document'); };
      await goOn(); const mine = plainDoc(true); await goOn();
      const all = diff(mine, otherPlain);
      const changes = all.map((c) => ({
        kind: c.kind, path: c.path, parts: c.kind === 'added' ? [...lastOfDoc(c.parts.slice(0, -1)), ...c.parts.slice(-1)] : lastOfDoc(c.parts), // (this document's node, or an added one's parent: a repeated key's last)
        ...('old' in c && 'new' in c ? (([o, n]) => ({ old: o, new: n }))(diffPreviewPair(c.old, c.new)) : 'old' in c ? { old: diffPreview(c.old) } : 'new' in c ? { new: diffPreview(c.new) } : {}),
      }));
      send({ id, changes, more: !!all.truncated, positional: !!all.positional, otherOk, otherWhy, otherDup, otherDupUnnamed, otherGuess, otherAs, otherEnc,
        otherLines: otherOk ? undefined : otherLines,
        otherText: !otherOk && e.data.otherFile && !isYamlName(otherName) && otherText.length < (1 << 20) ? otherText : undefined }); // (a file refused: its text, for the page to take off what is around it, as it does of a paste)
    } else if (cmd === 'arrays') {
      send({ id, ...(compact ? graphModelC(compact, [], 0, null, arraysWalk) : graphModel(R(), [], 0, null, arraysWalk)) });
    } else if (cmd === 'graph') {
      send({ id, ...(compact ? graphModelC(compact, e.data.parts, e.data.maxNodes ?? 200, e.data.sel || null) : graphModel(R(), e.data.parts, e.data.maxNodes ?? 200, e.data.sel || null)) });
    } else {
      send({ id, error: `unknown command ${cmd}` });
    }
  } catch (err) {
    // (a document nested past what a step can recurse -- Validate's, Diff's:
    // said as that, not as the engine's "Maximum call stack size exceeded")
    if ((err instanceof RangeError && /call stack/i.test(err.message)) || (err && err.name === 'InternalError' && /recursion/i.test(err.message)) /* (Firefox's: "too much recursion") */) { send({ id, error: cmd === 'jsonpath' ? 'the query nests too deeply — fewer parentheses or nested filters' : cmd === 'validate' ? 'validation ran out of stack — the schema refers to itself in a loop or nests too deeply, or the document nests too deeply' : (cmd === 'diff' ? 'the second document has a problem — nesting deeper than 1000 levels; fix it before diffing (its tree is a guess at what was meant)' /* (this one is capped at 1000 by its parse: the overflow is the second's, read by the fast path -- "one of the documents" named neither) */ : cmd === 'format' && ysrc !== null ? 'the YAML nests too deeply for the YAML writer to format it — Export JSON still works' /* ("for this" named no way out: 300 levels of block maps) */ : 'the document nests too deeply for this') }); return; }
    send({ id, error: String(err && err.message || err) });
  }
};