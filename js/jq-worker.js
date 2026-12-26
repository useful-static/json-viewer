// json.place jq worker: runs a jq filter (jq-web, vendored) off the page
// thread. jq on a large document takes seconds -- 11 s on 60 MB -- and on the
// page it froze everything, with no way to stop it; here the page stays live
// and Stop ends the run by ending this worker.
// jq 1.7 (vendor/jq.mjs: deps/jq-entry.mjs) keeps the numbers it passes
// through as written, but for one with an exponent (1e5 is written 1E+5; the
// page says so), and arithmetic is in doubles.
// in:  { id, text, filter }   out: { id, out } | { id, error }
import { loadLib } from './lib-load.js';
let jq = null;
// (jq.wasm failing to compile rejects inside the library, caught by no one:
// said as the run's failure, not left uncaught)
let running = null;
const ENGINE_FAIL = 'could not be loaded — its engine file (jq.wasm) came back as something else, an error page from the server; try again later';
const NO_WASM = 'could not run — WebAssembly, which its engine is, is not allowed here (a browser setting or policy)';
const engineFail = (m) => (/unsafe-eval|content security|disallowed by embedder/i.test(m) ? NO_WASM : ENGINE_FAIL); // (refused by the browser: no error page)
if (typeof WorkerGlobalScope !== 'undefined') self.onunhandledrejection = (e) => { e.preventDefault(); if (running != null) { const why = String((e.reason && e.reason.message) || e.reason).split('\n')[0]; /* (its engine file answered with no engine -- an error page, a 500: said so, not "expected magic word 00 61 73 6d") */ self.postMessage({ id: running, error: /magic word|CompileError/.test(why) ? engineFail(why) : 'could not be loaded — try again (' + why + ')', loadFailed: true }); running = null; } };
// (said once it runs: the page knows its file came)
if (typeof WorkerGlobalScope !== 'undefined') self.postMessage({ hello: true });
if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = async (e) => { // (imported elsewhere, for the tests: jqMessage)
  const { id, text, filter, raw } = e.data;
  const flags = raw ? ['-r'] : [];
  running = id;
  try {
    if (!jq) {
      // (loadLib: offline, said as offline -- "try again" never helps there)
      try { jq = await (await loadLib(new URL('../vendor/jq.mjs', import.meta.url), 'jq', Infinity, 'default')).default; } catch (err) { const m = String((err && err.message) || err).split('\n')[0].replace(/^jq /, ''); self.postMessage({ id, error: /expected magic word|CompileError/.test(m) ? engineFail(m) : m, loadFailed: /magic word|CompileError|^Aborted/.test(m) }); return; }
      self.postMessage({ loaded: true }); // (the page's 2-minute limit then says the filter, not a slow network)
    }
    // (a filter jq would read as its option -- "-n", "--version" -- read as
    // a filter: a space before it)
    // (jq's stderr on a run that succeeds -- debug, stderr -- the library
    // writes to the console only: kept, for the page to show)
    const t0 = Date.now(), out = await capture(() => jq.raw(text, /^-/.test(filter) ? ' ' + filter : filter, flags));
    // (raw, a string's NUL is left out by the engine: asked of the run's JSON, where one can be -- not after a
    // slow run: a second one past the page's limit lost the first's result)
    let nul = false;
    if (raw && Date.now() - t0 < 2000 && text.length <= PARTIAL_MAX && (/\\u0000/.test(text) || /\\u0000|implode|@base64d/.test(filter))) { try { const j = (await capture(() => jq.raw(text, /^-/.test(filter) ? ' ' + filter : filter, []))).v; nul = typeof j === 'string' && j.split('\n').some((l) => l[0] === '"' && /[^\\](?:\\\\)*\\u0000/.test(l)); } catch { /* (said of no output, then) */ } }
    self.postMessage({ id, nul, none: out.v === undefined, out: out.v === undefined ? '' : typeof out.v === 'string' ? out.v : JSON.stringify(out.v, null, 2), ...stderrOf(out.err) }); // (undefined: no output -- `empty` -- which threw on the page; none: said apart from an output that is "", raw)
  } catch (err) {
    const msg = String((err && err.message) || err);
    // (the engine itself failed -- a wasm trap: "null function", "memory
    // access out of bounds", on a document nested ~50 deep -- and its memory
    // is not to be trusted after: said so, for the page to end this worker;
    // kept, every later run failed until a reload)
    if ((typeof WebAssembly !== 'undefined' && err instanceof WebAssembly.RuntimeError) || /^(?:RuntimeError: )?(?:null function|function signature mismatch|memory access out of bounds|unreachable|table index is out of bounds|indirect call|call stack exhausted|Maximum call stack size exceeded)/i.test(msg)) {
      self.postMessage({ id, error: msg, crashed: true }); return;
    }
    // (its engine never compiled -- jq.wasm answered with an error page: "Aborted(CompileError … expected magic word" shown as jq's own message)
    if (/expected magic word|CompileError/.test(msg)) { self.postMessage({ id, error: engineFail(msg), loadFailed: true }); return; }
    // (an unpaired surrogate in a string, which JSON allows: jq refuses the document, said why)
    const why = /surrogate pair escape/i.test(msg) && /(?:^|[^\\])(?:\\\\)*\\u[dD][89abAB][0-9a-fA-F]{2}(?!\\u[dD][c-fC-F])/.test(text) ? ' — jq refuses a string holding an unpaired surrogate (\\ud800 alone), which this document has' : '';
    // (`input` with no input left: the library said "break", at no place -- error("break") has one)
    let said = jqMessage(msg);
    if (said === 'break' && /^jq: error \(at <unknown>\): break$/m.test(msg) && /\binputs?\b/.test(filter)) said = 'no more inputs — this document is the only input';
    self.postMessage({ id, error: said + why, ...(await partialOut(text, filter, msg, flags)) });
  } finally { if (running === id) running = null; } // (a rejection after the run is not its)
};

// A run that failed partway (exit 5, a runtime error): its outputs before
// the error, as jq writes them before it -- the library keeps no output of a
// failed run, so the filter runs again under try, which gives them and then
// the marker in place of the error. (A filter try cannot wrap -- an import
// first -- compiles to an error: none, as before.)
// (one a run: a document or filter holding the marker's text has it as its own)
const newMark = () => '\u0000json.place: the error ' + Math.random().toString(36).slice(2) + Date.now().toString(36);
// (each input value runs alone, jq going on past one that errs: every marker
// out, not the last only. The filter on try's line: $__loc__ said line 2.
// A document past PARTIAL_MAX not run again: twice the time -- 4.2 s on 50 MB)
const PARTIAL_MAX = 8 << 20;
// (jq's stderr on a run that succeeds -- debug, stderr -- the library writes
// to the console only: kept, for the page to show; cut between whole
// characters at STDERR_MAX, the cut said)
const STDERR_MAX = 20000;
async function capture(run) {
  let err = '';
  const warn = console.warn;
  console.warn = (...a) => { if (a[0] === '%cstderr%c: %c%s' && a.length > 4) err += String(a[4]) + '\n'; else warn.apply(console, a); };
  try { return { v: await run(), err }; } finally { console.warn = warn; }
}
function stderrOf(s) {
  if (!s) return {};
  if (s.length <= STDERR_MAX) return { stderr: s };
  const c = (s.charCodeAt(STDERR_MAX - 1) & 0xfc00) === 0xd800 ? STDERR_MAX - 1 : STDERR_MAX;
  return { stderr: s.slice(0, c), stderrCut: s.length };
}
async function partialOut(text, filter, msg, flags = []) {
  // (any exit code but a compile error's: halt_error(1) lost its outputs, unsaid)
  if (!/^Non-zero exit code: \d/.test(msg) || COMPILE.test(msg)) return {};
  if (text.length > PARTIAL_MAX) return { partialSkipped: true };
  try {
    const MARK = newMark(), mark = JSON.stringify(MARK);
    // (halt_error as halt: it ends the run, its outputs kept, and no try, ? or later input goes on after it)
    // (its debug output too: the run's own went into its error, the rest lost)
    const got = await capture(() => jq.raw(text, `def halt_error($c): halt; def halt_error: halt; try (${filter}\n) catch ${mark}`, flags)), out = got.v;
    const lines = (typeof out === 'string' ? out.split('\n') : []).filter((l) => l !== mark && l.replace(/^\u0000/, '') !== MARK.slice(1)); // (-r: the marker out unquoted, its NUL dropped)
    return { ...(lines.length && { out: lines.join('\n') }), ...stderrOf(got.err) }; // (as printed: raw, an output may be "")
  } catch { return {}; }
}

// jq's stderr as one line: "Non-zero exit code: 3\njq: error: syntax error,
// unexpected end of file (Unix shell quoting issues?) at <top-level>, line 1:
// \n.[\njq: 1 compile error" -> "syntax error, unexpected end of file at
// line 1 (.[)" -- the page puts "jq: " before it
const COMPILE = /^jq: \d+ compile errors?\s*$(?![^]*\S)/m; // (its last line)
const RUN_ERROR = /^jq: (?:error(?: \(at [^)]*\))|parse error)/;
export function jqMessage(s) {
  let lines = s.split('\n').map((l) => l.trim()).filter((l) => l && !/^Non-zero exit code/.test(l));
  // (a run's: no line of the filter is quoted. What debug and stderr wrote is not the error's -- shown as jq's stderr --
  // and an error's other lines are: error("l1\nl2\nl3") was "l1 (l2)", "a"|debug|tonumber ended in (["DEBUG:","a"]))
  if (/^Non-zero exit code/.test(s) && !COMPILE.test(s)) {
    const own = lines.filter((l) => !l.startsWith('["DEBUG:",')), at = own.findIndex((l) => RUN_ERROR.test(l));
    if (at < 0) { if (own.length) lines = own; }
    else { lines = []; for (const l of own.slice(at)) { if (RUN_ERROR.test(l)) lines.push(l); else lines[lines.length - 1] += ' ' + l; } }
  }
  const said = [];
  let quoted = null;
  for (const l of lines) {
    if (/^jq: \d+ compile errors?$/.test(l) && COMPILE.test(s)) continue;
    // (error(null), error({..}): "error (at inputString:0) (not a string): null" -- the
    // library's own file name and the prefix were shown)
    const m = /^jq: (?:error(?: \(at [^)]*\))?( \(not a string\))?:(?: |$)|parse error: )?(.*)$/.exec(l);
    if (m && l.startsWith('jq:')) said.push((m[1] ? 'error with a value that is not a string: ' : '') + (m[2] || 'error with an empty message').replace(' (Unix shell quoting issues?)', '').replace(/ at <top-level>, (line \d+):$/, ' at $1').replace(/ at <top-level>, (line \d+)$/, ' at $1'));
    else if (quoted === null) quoted = l; // (the filter's line, quoted under an error)
  }
  // (halt_error of a non-string, nothing printed: "Non-zero exit code: 5" was the message)
  if (!said.length) { const x = /Non-zero exit code: (\d+)/.exec(s); return lines.join(' ') || (x ? `halt_error stopped the filter with exit code ${x[1]}` : s); }
  // (one place said once: "…INVALID_CHARACTER at line 1; try .[\"field\"] … at line 1")
  for (let k = 0; k < said.length - 1; k++) { const at = / at line \d+$/.exec(said[k]); if (at && said[said.length - 1].endsWith(at[0])) said[k] = said[k].slice(0, -at[0].length); }
  return said.join('; ') + (quoted !== null ? ` (${quoted.length > 60 ? quoted.slice(0, 59) + '…' : quoted})` : '');
}
