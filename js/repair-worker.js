// json.place repair worker: jsonrepair, off the document's worker. A repair
// slows with size squared -- minutes on a few MB with many problems -- and
// run on the document's worker it held every query and edit behind it, could
// not be stopped, and, finishing after the page had given up, swapped the
// worker's document for the repaired one the page never showed. Here the page
// ends a run by ending this worker, and the repaired text is only a text: the
// page parses it when it takes it.
// in:  { id, text }   out: { id, text, emptyAt } | { id, error }
import { loadLib } from './lib-load.js';

// An empty element -- "[1,2,3,,4]", "[,1]", "{,"a":1}": jsonrepair reads its
// second comma as the start of a new array, [[1,2,3],4], and says nothing.
// Where the first one is, so the page can point at it after the repair (a
// refusal pointed inside strings jsonrepair reads, and stopped repairs that
// were right): a comma whose last significant character before it is "[",
// "{" or another comma; strings -- "...", '...', “...”, ‘...’, `...`,
// ´...´, as jsonrepair reads them -- and comments passed over. (Dropping them
// first was tried: jsonrepair also reads curly quotes, backticks and an
// unclosed string, and a ,, inside one of those went from the value; telling
// the two apart cost a second repair and failed on what JSON.parse rejects.)
const CLOSE = { '"': '"', "'": "'", '\u201c': '\u201d\u201c', '\u2018': '\u2019\u2018', '`': '`', '\u00b4': '\u00b4' };
export function firstEmptyElement(t) {
  let last = '', i = 0;
  const n = t.length;
  while (i < n) {
    const c = t[i];
    const close = CLOSE[c];
    if (close) {
      let j = i + 1;
      while (j < n && !close.includes(t[j])) { if (t[j] === '\\') j++; j++; }
      i = j + 1; last = '"'; continue;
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
    const { jsonrepair } = await loadLib(new URL('../vendor/jsonrepair.mjs', import.meta.url), 'Repair (jsonrepair)');
    const at = firstEmptyElement(text);
    let out;
    // (a failure said with the ,, that may be its cause: "Colon expected at
    // position 11" was all of {"a":1,,"b":2})
    // (only when the failure is at or past it: "{"x" ::: 1, "a": [1,,2]}" failed at 6, the ,, at 21)
    try { out = jsonrepair(text); } catch (err) { const msg = String(err && err.message || err), m = /position (\d+)/.exec(msg), b = text.slice(0, at); throw new Error(msg + (at >= 0 && (!m || +m[1] >= at) ? ` — perhaps the empty element (,,) at line ${b.split('\n').length}, column ${at - b.lastIndexOf('\n')}: remove it, then Repair` : '')); }
    self.postMessage({ id, text: out, ...(at >= 0 ? { emptyAt: at } : null) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
