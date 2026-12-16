// json.place repair worker: jsonrepair, off the document's worker. A repair
// slows with size squared -- minutes on a few MB with many problems -- and
// run on the document's worker it held every query and edit behind it, could
// not be stopped, and, finishing after the page had given up, swapped the
// worker's document for the repaired one the page never showed. Here the page
// ends a run by ending this worker, and the repaired text is only a text: the
// page parses it when it takes it.
// in:  { id, text }   out: { id, text } | { id, error }
import { loadLib } from './lib-load.js';

// Empty elements -- "[1,2,3,,4]", "[,1]", "{,"a":1}" -- dropped first:
// jsonrepair read the second comma as the start of a new array,
// [[1,2,3],4], and said nothing. A comma whose last significant character
// before it is "[", "{" or another comma goes; strings ("..." and '...') and
// comments are passed over as they are.
export function dropEmptyElements(t) {
  let out = '', last = '', i = 0, from = 0, changed = false;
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
    if (c === ',' && (last === '[' || last === '{' || last === ',')) {
      out += t.slice(from, i); from = i + 1; changed = true; i++; continue;
    }
    if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') last = c;
    i++;
  }
  return changed ? out + t.slice(from) : t;
}

// (a string's text as jsonrepair reads it: the scanner knows " and ' only,
// and jsonrepair takes curly quotes, backticks, an unclosed string -- a ,,
// inside one of those was dropped from the value. The dropped text's
// repair is taken only when every string in it is the plain repair's)
const stringsOf = (json) => { const out = []; JSON.parse(json, function (k, v) { if (typeof v === 'string') out.push(v); if (k !== '' && !Array.isArray(this)) out.push('\u0000k' + k); return v; }); return out.sort().join('\u0000'); }; // (object keys too; an array's positions are no strings)
export function repairWith(jsonrepair, text) {
  const pre = dropEmptyElements(text);
  if (pre === text) return { text: jsonrepair(text), droppedEmpty: false };
  const dropped = jsonrepair(pre);
  let plain = null;
  try { plain = jsonrepair(text); } catch { /* (it failed where the dropped one did not) */ }
  if (plain === null) return { text: dropped, droppedEmpty: true };
  return stringsOf(dropped) === stringsOf(plain) ? { text: dropped, droppedEmpty: true } : { text: plain, droppedEmpty: false };
}

if (typeof WorkerGlobalScope !== 'undefined') self.postMessage({ ready: true });
if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = async (e) => {
  const { id, text } = e.data;
  try {
    const { jsonrepair } = await loadLib(new URL('../vendor/jsonrepair.mjs', import.meta.url), 'Repair (jsonrepair)');
    self.postMessage({ id, ...repairWith(jsonrepair, text) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
