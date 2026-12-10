// json.place worker: parse/lint, search and format run off the main thread so
// a large document never blocks the page. Keeps the last parsed tree; search
// results carry paths (the main thread resolves them against its own copy).
import { parse } from './json-parse.js';
import { searchTree } from './fuzzy.js';
import { format } from './format.js';

let root = null;

self.onmessage = (e) => {
  const { id, cmd } = e.data;
  try {
    if (cmd === 'parse') {
      const res = parse(e.data.text);
      root = res.root;
      self.postMessage({ id, ok: res.ok, root: res.root, errors: res.errors, stats: res.stats });
    } else if (cmd === 'search') {
      const matches = root ? searchTree(root, e.data.query, { cap: e.data.cap ?? 500 }) : [];
      self.postMessage({ id, matches: matches.map((m) => ({ parts: m.path, kind: m.kind, score: m.score, preview: m.preview })) });
    } else if (cmd === 'format') {
      const text = root ? format(root, { minify: !!e.data.minify, indent: e.data.indent ?? 2 }) : '';
      self.postMessage({ id, text });
    } else {
      self.postMessage({ id, error: `unknown command ${cmd}` });
    }
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};