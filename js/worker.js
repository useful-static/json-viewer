// json.place worker: the parsed tree STAYS here. The main thread receives only
// small descriptors — a window of children, a path's location, the node at an
// offset — never a clone of the whole tree (the M1 boot wall). Parse, search,
// format and share-encode all run off the main thread.
import { parse } from './json-parse.js';
import { searchTree } from './fuzzy.js';
import { format } from './format.js';
import { encodeShare, decodeShare } from './share.js';
import { descOf, childrenWindow, locate, atOffset } from './tree-query.js';
import { MAX_TEXT, tooLarge } from './limits.js';

let root = null;
let text = '';

function parseResult(t) {
  const res = parse(t);
  root = res.root; text = t;
  return { ok: res.ok, errors: res.errors, stats: res.stats, root: descOf(res.root) };
}

self.onmessage = async (e) => {
  const { id, cmd } = e.data;
  try {
    if (cmd === 'parse') {
      if (e.data.text.length > MAX_TEXT) { self.postMessage({ id, error: tooLarge(e.data.text.length) }); return; }
      self.postMessage({ id, ...parseResult(e.data.text) });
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
      const out = format(root, { minify: !!e.data.minify, indent: e.data.indent ?? 2 });
      // re-parse here (worker-side) so the main thread never re-parses or clones
      self.postMessage({ id, text: out, ...parseResult(out) });
    } else if (cmd === 'share') {
      self.postMessage({ id, payload: await encodeShare(text) });
    } else {
      self.postMessage({ id, error: `unknown command ${cmd}` });
    }
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};