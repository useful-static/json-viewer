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
    self.postMessage({ id, error: said + (why || jqHint(filter, said, text)), ...(await partialOut(text, filter, msg, flags)) });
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
  // (not in brackets: "(.users | map(.name)" showed the missing ")" as there)
  return said.join('; ') + (quoted !== null ? ` — in: ${quoted.length > 60 ? quoted.slice(0, 59) + '…' : quoted}` : '');
}

// What to type instead, for the everyday slips: jq's own words -- "users/0 is
// not defined", "unexpected INVALID_CHARACTER" -- do not say it. '' for none.
const OTHER_NAMES = {
  len: 'length', count: 'length', size: 'length', filter: 'map(select(…))', where: 'map(select(…))', find: 'map(select(…))',
  sortby: 'sort_by(…)', groupby: 'group_by(…)', sum: 'add', avg: 'add / length', average: 'add / length', mean: 'add / length',
  upper: 'ascii_upcase', uppercase: 'ascii_upcase', toUpperCase: 'ascii_upcase', lower: 'ascii_downcase', lowercase: 'ascii_downcase', toLowerCase: 'ascii_downcase',
  delete: 'del(…)', remove: 'del(…)', to_csv: '@csv', tocsv: '@csv', distinct: 'unique', startsWith: 'startswith(…)', endsWith: 'endswith(…)', includes: 'contains(…)',
};
const otherName = (n) => (Object.hasOwn(OTHER_NAMES, n) ? OTHER_NAMES[n] : null);
// (functions jq has, or the filter defines, asked for with another number of things in the brackets: of .users | map it said "jq has no such function")
const TAKES_NONE = new Set('length keys keys_unsorted values type tostring tonumber tojson fromjson ascii_downcase ascii_upcase reverse add to_entries from_entries not floor ceil round sqrt fabs min max unique sort transpose explode implode now fromdate todate utf8bytelength empty'.split(' '));
const TAKES_SOME = new Set('map select sort_by group_by unique_by min_by max_by has in inside contains test match capture scan split splits sub gsub startswith endswith ltrimstr rtrimstr join range del path paths map_values with_entries walk getpath setpath delpaths index rindex indices limit until while repeat nth strptime strftime pick flatten first last any all recurse'.split(' '));
// (functions of a newer jq than the one here, by name and number of things in the brackets: "jq has no such function" was said
// of trim, which jq's own manual has -- and what does the same here)
const NEWER = new Map(Object.entries({ 'trim/0': String.raw`sub("^\\s+"; "") | sub("\\s+$"; "")`, 'ltrim/0': String.raw`sub("^\\s+"; "")`, 'rtrim/0': String.raw`sub("\\s+$"; "")`, 'trimstr/1': 'ltrimstr(…) | rtrimstr(…)', 'toboolean/0': 'if type == "string" then fromjson else . end', 'add/1': '[…] | add', 'skip/2': '[…][n:][]', 'have_literal_numbers/0': 'true', 'have_decnum/0': 'true' }));
export function jqHint(filter, said, text = '') {
  if (/^\s*\$(?:\.|\[)/.test(filter)) return ''; // (a JSONPath: the page says so)
  const h = hintOf(filter, said, text);
  return h ? ' — ' + h : '';
}
function hintOf(filter, said, text) {
  const bare = filter.replace(/"(?:[^"\\]|\\.)*"|#[^\n]*/g, (m) => (m[0] === '"' ? '""' : '')); // (its strings emptied, its comments out, in one pass -- a " in a comment opens none: "# it's …" was a text in single quotes)
  const undef = /^([A-Za-z_]\w*)\/(\d+) is not defined at line \d/.exec(said), syntax = /^syntax error[^]* at line \d/.test(said);
  if (undef || syntax) {
    if (/^\s*jq\s|^\s*'[^]*'\s*$/.test(filter)) return 'type the filter alone: no "jq" before it, no quotes around it, no file name after it';
    if (/[“”„‘’]/.test(bare)) return 'text goes in straight quotes ("), not curly ones';
    if (bare.includes("'")) return 'text goes in double quotes ("), not single ones';
    { const k = /\.([A-Za-z_]?\w*[^\x00-\x7f][^\s.[\]|(){},:;="]*)/.exec(bare); if (k && /INVALID_CHARACTER/.test(said)) return `a key with letters past a–z goes in quotes: ."${k[1]}"`; } // (.名前, .Größe)
    if (/\[\*\]/.test(bare)) return 'each item is [] in jq, not [*]';
    if (/&&|\|\||===|!==|!(?!=)/.test(bare)) return 'jq writes and, or, == and != — and for “not”, | not after the value';
    let m = /\.([A-Za-z_]\w*)\(\s*(\))?/.exec(bare);
    if (m) return `a function goes after a |, not after a dot: | ${otherName(m[1]) || m[1] + (m[2] ? '' : '(…)')}`;
    m = /\.([A-Za-z_]\w*(?:-\w+)+)/.exec(bare);
    if (m && (syntax || m[1].split('-').slice(1).includes(undef[1]))) return `a key with a hyphen goes in quotes: ."${m[1]}"`; // (.count-1 | len: the "len" is what is not defined)
    m = /[\w.\])?]\[([A-Za-z_][\w-]*)\]/.exec(bare); // (after a value: [keys] is a list)
    if (m && (syntax || m[1].split('-')[0] === undef[1])) return `a key in brackets goes in quotes: ["${m[1]}"]`;
  }
  if (undef) {
    const n = undef[1], first = new RegExp(`^\\s*${n}\\b`).test(bare), other = otherName(n);
    const own = new RegExp(`\\bdef\\s+${n}\\b`).test(bare), none = undef[2] === '0';
    if (!own && NEWER.has(`${n}/${undef[2]}`) && !(none && first && new RegExp(`"${n}"\\s*:`).test(text))) return `a newer jq than the one here has ${n}; the same here: ${NEWER.get(`${n}/${undef[2]}`)}`;
    if (own || TAKES_NONE.has(n) || TAKES_SOME.has(n)) {
      if (none && first && !own && new RegExp(`"${n}"\\s*:`).test(text)) return `a key begins with a dot: .${n}`;
      if (n === 'join' && none) return 'it needs what goes between the items: join(",")';
      if (undef[2] === '1' && /^(?:unique|sort|max|min)$/.test(n)) return `with something in the brackets it is ${n}_by(…)`;
      if (none) return `it needs something in its brackets: ${n}(…)`;
      return !own && undef[2] === '2' && /_by$/.test(n) ? `${n} takes one thing in its brackets; for two keys, a , between them` : own || TAKES_SOME.has(n) ? `${n} takes another number of things in its brackets, with a ; between them` : `nothing goes in its brackets: the value goes before it, as .key | ${n}`;
    }
    if (other && !first) return `jq’s name for it is ${other}`;
    if (new RegExp(`"${n}"\\s*:`).test(text)) return `a key begins with a dot: .${n}`;
    if (other) return `jq’s name for it is ${other}`;
    if (n === 'join') return 'it needs what goes between the items: join(",")';
    if (undef[2] === '1' && /^(?:unique|sort|max|min|group)$/.test(n)) return `with something in the brackets it is ${n}_by(…)`;
    return `jq has no such function; a key begins with a dot (.${n}), text goes in double quotes ("${n}")`;
  }
  if (syntax) {
    if (bare.replace(/""/g, '').includes('"')) return 'a closing " is missing';
    const open = [];
    for (const c of bare) {
      if ('([{'.includes(c)) open.push(c);
      else if (')]}'.includes(c) && open.pop() !== '([{'[')]}'.indexOf(c)]) return `a ${c} with no opening one before it`;
    }
    if (open.length) return `not closed: ${open.join(' ')}`;
    if (/\|\s*$/.test(bare)) return 'nothing comes after the last |';
    let m = /\.\.([A-Za-z_]\w*)/.exec(bare);
    if (m) return `for a key at any depth: .. | .${m[1]}? // empty`;
    m = /\.([A-Za-z_]\w*) +(?!(?:and|or|as|then|elif|else|end|not|if|catch)\b)([A-Za-z_]\w*)(\s*:)?/.exec(bare);
    if (m) return m[3] ? `a comma is missing before ${m[2]}:` : `a function goes after a | (.${m[1]} | ${otherName(m[2]) || m[2]}); a key with a space goes in quotes (."${m[1]} ${m[2]}")`;
    return '';
  }
  let m = /^Cannot index array with string "([^"]*)"$/.exec(said);
  if (m && m[1] === 'length') return 'the number of items is | length, not .length';
  if (m && /^\d+$/.test(m[1])) return `an item’s number has no quotes: [${m[1]}]`;
  // (a document that is an array itself: the page gives the filter for it)
  if (m && !/^\s*\[/.test(text)) return `an array is in the way: put [] after its name for each of its items, or [0] for the first, then .${/^[A-Za-z_]\w*$/.test(m[1]) ? m[1] : JSON.stringify(m[1])}`;
  if (/^Cannot index object with number$/.test(said)) return 'an object has keys, not numbers: a dot and the key, or .[] for every value';
  if (/^Cannot iterate over null\b/.test(said)) return /\[\s*\]/.test(bare) ? 'the value before [] is null, or there is no such key (capitals count); []? passes over it' : 'the value it goes through is null, or there is no such key (capitals count)';
  m = /^(string|number) \([^]*\) and (string|number) \([^]*\) cannot be added$/.exec(said);
  if (m && m[1] !== m[2]) return 'to put a number into text: (.key | tostring)';
  return '';
}
