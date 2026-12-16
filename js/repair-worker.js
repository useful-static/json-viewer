// json.place repair worker: jsonrepair, off the document's worker. A repair
// slows with size squared -- minutes on a few MB with many problems -- and
// run on the document's worker it held every query and edit behind it, could
// not be stopped, and, finishing after the page had given up, swapped the
// worker's document for the repaired one the page never showed. Here the page
// ends a run by ending this worker, and the repaired text is only a text: the
// page parses it when it takes it.
// in:  { id, text }   out: { id, text } | { id, emptyAt } | { id, error }
import { loadLib } from './lib-load.js';

// An empty element -- "[1,2,3,,4]", "[,1]", "{,"a":1}": jsonrepair reads its
// second comma as the start of a new array, [[1,2,3],4], and says nothing.
// Where the first one is, so the page can point at it and not repair: a
// comma whose last significant character before it is "[", "{" or another
// comma, strings ("..." and '...') and comments passed over. (Dropping them
// first was tried: jsonrepair also reads curly quotes, backticks and an
// unclosed string, and a ,, inside one of those went from the value; telling
// the two apart cost a second repair and failed on what JSON.parse rejects.)
export function firstEmptyElement(t) {
  let last = '', i = 0;
  const n = t.length;
  while (i < n) {
    const c = t[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && t[j] !== c) { if (t[j] === '\\') j++; j++; }
      i = j + 1; last = c; continue;
    }
    if (c === '/' && t[i + 1] === '/') { const j = t.indexOf('\n', i); i = j < 0 ? n : j; continue; }
    if (c === '/' && t[i + 1] === '*') { const j = t.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; }
    if (c === ',' && (last === '[' || last === '{' || last === ',')) return i;
    if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') last = c;
    i++;
  }
  return -1;
}

if (typeof WorkerGlobalScope !== 'undefined') self.postMessage({ ready: true });
if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = async (e) => {
  const { id, text } = e.data;
  try {
    const at = firstEmptyElement(text);
    if (at >= 0) { self.postMessage({ id, emptyAt: at }); return; }
    const { jsonrepair } = await loadLib(new URL('../vendor/jsonrepair.mjs', import.meta.url), 'Repair (jsonrepair)');
    self.postMessage({ id, text: jsonrepair(text) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
