// json.place jq worker: runs a jq filter (jq-web, vendored) off the page
// thread. jq on a large document takes seconds -- 11 s on 60 MB -- and on the
// page it froze everything, with no way to stop it; here the page stays live
// and Stop ends the run by ending this worker.
// jq 1.7 (vendor/jq.mjs: deps/jq-entry.mjs) keeps the numbers it passes
// through as written.
// in:  { id, text, filter }   out: { id, out } | { id, error }
let jq = null;
// (jq.wasm failing to compile rejects inside the library, caught by no one:
// said as the run's failure, not left uncaught)
let running = null;
if (typeof WorkerGlobalScope !== 'undefined') self.onunhandledrejection = (e) => { e.preventDefault(); if (running != null) { self.postMessage({ id: running, error: 'could not be loaded — try again (' + String((e.reason && e.reason.message) || e.reason).split('\n')[0] + ')', loadFailed: true }); running = null; } };
if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = async (e) => { // (imported elsewhere, for the tests: jqMessage)
  const { id, text, filter } = e.data;
  running = id;
  try {
    if (!jq) {
      try { jq = await (await import('../vendor/jq.mjs')).default; } catch (err) { self.postMessage({ id, error: 'could not be loaded — try again (' + String((err && err.message) || err).split('\n')[0] + ')', loadFailed: true }); return; }
    }
    const out = await jq.raw(text, filter);
    self.postMessage({ id, out: out === undefined ? '' : typeof out === 'string' ? out : JSON.stringify(out, null, 2) }); // (undefined: no output -- `empty` -- which threw on the page)
  } catch (err) {
    self.postMessage({ id, error: jqMessage(String((err && err.message) || err)) });
  } finally { if (running === id) running = null; } // (a rejection after the run is not its)
};

// jq's stderr as one line: "Non-zero exit code: 3\njq: error: syntax error,
// unexpected end of file (Unix shell quoting issues?) at <top-level>, line 1:
// \n.[\njq: 1 compile error" -> "syntax error, unexpected end of file at
// line 1 (.[)" -- the page puts "jq: " before it
export function jqMessage(s) {
  const lines = s.split('\n').map((l) => l.trim()).filter((l) => l && !/^Non-zero exit code/.test(l));
  const said = [];
  let quoted = null;
  for (const l of lines) {
    if (/^jq: \d+ compile errors?$/.test(l)) continue;
    const m = /^jq: (?:error(?: \(at [^)]*\))?: |parse error: )?(.*)$/.exec(l);
    if (m && l.startsWith('jq:')) said.push(m[1].replace(' (Unix shell quoting issues?)', '').replace(/ at <top-level>, (line \d+):$/, ' at $1').replace(/ at <top-level>, (line \d+)$/, ' at $1'));
    else if (quoted === null) quoted = l; // (the filter's line, quoted under an error)
  }
  if (!said.length) return lines.join(' ') || s;
  return said.join('; ') + (quoted !== null ? ` (${quoted.length > 60 ? quoted.slice(0, 59) + '…' : quoted})` : '');
}
