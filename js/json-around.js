// JSON with something around it, as it is on a clipboard: words before and
// after it, line numbers or "> " before each line, a shell's prompt and command,
// HTTP headers, a log line's time, "const x = ". Pasted, it was YAML with
// problems ("Here is the JSON:" is a key), and Repair refused YAML.
// A paste takes a reading only where what is left is JSON as it stands. No
// YAML is lost by it: a { or [ at the margin, below a line of text no deeper
// than it, is no YAML -- a flow value stands deeper than its key -- but after
// "---", comments, a tag or an anchor alone, which are left as they are.
// Repair takes one also when the rest needs repair. What was left out is said.
import { LOG_TIME } from './yaml.js';
import { linePrefix, assigned, short, strays } from './json-wraps.js';
import { csvShape } from './csv-import.js';

const MAX = 32 << 20, LEAD = 8192, TAIL = 2048; // (what may stand before and after: a long article with an example in it is no JSON)
// (an object, or an array -- not "[1]", "[3, 4]": a note's number in prose)
function parses(s) {
  if (!/^\s*[[{]/.test(s)) return false;
  try { const v = JSON.parse(s); return !Array.isArray(v) || !v.length || v.length > 2 || v.some((x) => typeof x !== 'number'); } catch { return false; }
}
const PROMPT = /^\s*(?:PS [^\n>]*>|>>>|\[[^\]\n]+\]\s?[$#%]|[\w.-]+@[\w.-]+[^\n$#%]{0,80}[$#%]|[\u279c\u276f\u03bb]|[$%](?!\s+Total\b))(?:\s+\S|\s*$)/;
const COMMAND = /^\s*(?:sudo\s+)?(?:curl|wget|https?|xh|kubectl|aws|az|gcloud|gh|docker|jq|cat|npm|node|python3?)\s+\S/;
const STATUS = /^(?:HTTP\/[\d.]+ \d{3}\b|(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) \S+(?: HTTP\/[\d.]+)?\s*$)/;
// (a name with a - in it may hold JSON, as X-Pagination, HX-Trigger, Report-To do -- "Request: {…}" and "Request-Body: {…}" are no headers)
const HEADER = /^(?:nel:|(?=\w+-)(?![\w-]*(?:body|payload|data|json|request|response):)[A-Za-z][\w-]*:(?:\s|$)|[A-Za-z][\w-]*:(?!\s*[[{])(?:\s|$))/i, KNOWN_HEADER = /^(?:content-(?:type|length|encoding)|date|server|cache-control|etag)\s*:/i;

// Does what would be left out hold JSON of its own -- "Request: {"id": 1}" over an answer? Then which of the two is
// meant is not known, and the text stays whole. A value of its own ends its line, or goes over several lines: one in `…`,
// within a sentence ("send {"id": 1} for one", "papers agree [1, 2, 3]."), a command's or code's (d["id"]) is an example.
// (fenced: beside a ``` block, a list is one on lines of its own only: "- tags: ["a", "b"]" explains the block)
export function holdsJson(s, fenced = false) {
  if (s.length > 1e6) s = `${s.slice(0, 5e5)}\n${s.slice(-5e5)}`; // (on the page's own thread: 3.9 MB of such lines took 3.8 s)
  s = s.replace(/(`+)[^`\n]+\1/g, '``');
  if (/\{[ \t]*\r?\n\s*"|(?<![\w)\]])\[[ \t]*\r?\n\s*(?:["{[\d-]|true\b|false\b|null\b)/.test(s)) return true;
  if (/^[ \t]*(?:[\w .-]{1,40}:[ \t]*)?\{[ \t]*"[^\n]*,[ \t]*\r?$/m.test(s)) return true; // (Request: {"id": 5,\n "b": 6})
  for (const l0 of s.split('\n')) {
    const l = l0.trimEnd(); if (!/[\]}][,;]?$/.test(l)) continue;
    if (/^\s*(?:[\w .-]{1,40}:\s*)?\{\s*"/.test(l)) return true; // (after a label, whole or not)
    if (/^\s*[[{]/.test(l) && parses(l.replace(/[,;]$/, ''))) return true;
    const re = /(?<![\w)\]])(?:\{\s*"|\[\s*(?:["{[]|-?\d|true\b|false\b|null\b))/g; let m, k = 0;
    while (k++ < 5 && (m = re.exec(l))) {
      if (fenced && l[m.index] === '[' && !/^\[\s*\{/.test(l.slice(m.index, m.index + 9))) continue;
      if (parses(l.slice(m.index).replace(/[,;]$/, ''))) return true;
    }
  }
  return false;
}
// (JSON within the words left out, for the message: "send {"id": 7} for one")
export function jsonIn(s) {
  const m = /\{\s*"[^\n]{0,60}|\[\s*(?:["{]|-?\d[^\]\n]{0,40},)[^\n]{0,60}/.exec(s.replace(/(`+)[^`\n]+\1/g, '``')); if (!m) return '';
  // (its first piece that reads as JSON: "with {"a": 1} to {b}" ran on to {b}; and that there is another after it)
  const w = m[0][0] === '{' ? '}' : ']'; let e = -1, k = m[0].indexOf(w);
  for (; k > 0; k = m[0].indexOf(w, k + 1)) if (parses(m[0].slice(0, k + 1))) { e = k; break; }
  if (e < 0) e = m[0].lastIndexOf(w);
  const one = e > 0 ? m[0].slice(0, e + 1) : m[0], more = /\{\s*"|\[\s*(?:["{]|-?\d[^\]\n]{0,40},)/.test(s.replace(/(`+)[^`\n]+\1/g, '``').slice(m.index + one.length));
  return short(one) + (more ? ' and more' : '');
}
// (words, by their lines: no brace, no bracket or quote left open, no member or list of a document, no YAML that may stand before a { at the margin)
function isWords(ls) {
  const s = ls.join('\n');
  return /[\p{L}$%#>]/u.test(s) && !/[{}]/.test(s) && s.split('"').length % 2 === 1 && s.split('[').length === s.split(']').length && !ls.every((l) => /^\s*#/.test(l)) && !holdsJson(s) &&
    !ls.some((l) => /^\s*(?:---(?:\s|$)|\.\.\.\s*$|\/[/*]|[!&]\S|%(?:YAML|TAG)\b|,|"[^"\n]*"\s*:)|[,([]\s*$/.test(l));
}
// the lines before it (or after): what they are, for the message, or null
function linesSaid(text, yamlToo) {
  let cmd = '', http = false, inCmd = false, inHead = false, rest = [];
  for (const l of text.split(/\r?\n/)) {
    if (inCmd) { inCmd = /\\\s*$/.test(l); continue; }
    if (PROMPT.test(l) || COMMAND.test(l)) { cmd ||= l; inCmd = /\\\s*$/.test(l); inHead = false; continue; }
    const h = l.replace(/^(?:[<>] ?|\s+)/, ''); // (curl -v's marks)
    if (STATUS.test(h)) { http = inHead = true; continue; }
    if (inHead && HEADER.test(h)) continue;
    if (!h.trim()) { inHead = false; continue; }
    if ((cmd || http) && /^(?:\* |[{}] \[(?:\d+ bytes data|data not shown)\])/.test(l)) continue; // (curl -v's notes, an old curl's too -- not { "id": 1 }, an answer of its own)
    rest.push(l);
  }
  // (headers without their status line, as a browser's tools copy them)
  if (rest.length && rest.every((l) => HEADER.test(l.trim())) && (rest.some((l) => /^(?:content-|etag|cache-control)/i.test(l.trim())) || rest.filter((l) => KNOWN_HEADER.test(l.trim())).length > 1)) { http = true; rest = []; } // ("server: web" alone is a config's key)
  if (rest.length && !isWords(rest)) return null;
  if (!yamlToo && rest.filter((l) => /^\s*[\w.-]+:\s+\S/.test(l)).length > 1) return null; // (keys and values: a YAML document with a problem, not words)
  return [cmd && `the command “${short(cmd)}”`, http && 'the HTTP headers', rest.length && `the words “${short(rest.join(' '))}”`].filter(Boolean);
}
// (a log line's time, then its level and names, then the value)
const STAMP = /^\s*\[?(?:\d{4}[-/]\d\d[-/]\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?)?(?:\s?Z|\s?[+-]\d\d:?\d\d)?|\d\d:\d\d:\d\d(?:[.,]\d+)?|[A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d)\]?(?=[\s{])/;
const LEVEL = /\b(?:trace|debug|info|notice|warn(?:ing)?|err(?:or)?|fatal|crit(?:ical)?)\b/i;
// (many: one of several such lines. A time yaml.js reads as a log's, never YAML, leaves no key to keep: "… 10:00:00 myapp: {…}" opened as neither)
function stamped(t, many = false) {
  const m = STAMP.exec(t.slice(0, 256)); if (!m) return null;
  const j = t.slice(m[0].length, m[0].length + 300).search(/\{|\[(?=\s*[{"])/); if (j < 0) return null;
  const lead = t.slice(0, m[0].length + j), more = lead.slice(m[0].length).trim();
  // ("2026-12-27 10:00:00: {"a": 1}" is a YAML key -- "INFO app:" and "app[42]:" after the time are a log's, as are Go's "main.go:20:" and Heroku's "app[web.1]:")
  if (/["\n]/.test(lead) || (/:$/.test(lead.trim()) && !/(?:\[(?:\w+\.)?\d+\]|\.(?:go|py|rb|rs|[cm]?[jt]sx?|java|kt|scala|swift|cs|c|cc|cpp|cxx|h|hpp|php|lua|exs?|erl|dart|zig|pl|sh):\d+):$/.test(more) && !LEVEL.test(more) && !(many && LOG_TIME.test(t)))) return null;
  return { text: t.slice(lead.length).trimEnd(), what: `“${short(lead)}” before it` };
}
// (a value on lines of its own, from a { or [ at the margin to the last line that ends in one)
function* blocks(t, valid) {
  const from = Math.max(0, t.length - TAIL); let z = -1;
  // (an answer without a line end, curl -v's note glued to it: `{"a":1}* Connection #0 to host example.com left intact`)
  for (const m of t.slice(from).matchAll(/[\]}](?=[ \t]*%?[ \t]*\r?$|\* (?:Connection #\d|Closing connection\b))/gm)) z = from + m.index + 1; // (%: zsh's mark for no line end)
  if (z < 0) { if (valid) return; z = t.length; } // (cut off)
  const after = linesSaid(t.slice(z).replace(/^[ \t]*%/, ''), valid); if (!after) return;
  // (not a template's {{ and {% -- "[{" is how a list of records begins)
  const re = /^([ \t]*)(?:\[|\{(?![{%]))/gm, head = t.slice(0, LEAD + 256); let k = 0, m;
  while ((m = re.exec(head)) && m.index <= LEAD && k++ < 5) {
    const lead = t.slice(0, m.index); if (!lead.trim() || m.index >= z) continue;
    if (lead.split('\n').some((l) => l.trim() && /^[ \t]*/.exec(l)[0].length < m[1].length)) continue; // (deeper than a line before it: a YAML key's value)
    const before = linesSaid(lead, valid); if (!before || !before.length) continue;
    const said = [...before, ...after];
    // (keys: "Status: 200 OK⏎Time: 35 ms" over it, more than one key and value -- a paste leaves them out, Repair does not)
    yield { text: t.slice(m.index, z), what: `${said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}` : said[0]} ${after.length ? 'around' : 'before'} it`, block: true, keys: valid && !(linesSaid(lead, false) && linesSaid(t.slice(z).replace(/^[ \t]*%/, ''), false)) };
  }
}
// (a log's start before a whole value on every line -- docker compose's "web-1  | ", kubectl's "[pod/web-1/app] ", a time --
// or an event stream's "data: ": a table of 2 columns, a YAML of times for keys. From two lines on; one alone is as it was)
// (compose puts a space before its |, and a service has a letter in its name: psql -tA's 1001|{…} is a table, its ids no log's)
// (and the time after the name: "docker compose logs -t", "kubectl logs --prefix --timestamps")
const NAME_BEFORE = /^(?:(?=[\w.-]*[A-Za-z])[\w.-]{1,100} +\| ?|\[pod\/[^\]\n]{1,200}\] )(?:\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d) )?\s*(?=[[{])/;
function logLines(t) {
  if (t.length > 4 << 20) return null;
  // (what each line had before it is said where it is not the same: "alice | {…}", "bob | {…}" said the first line's name only)
  const out = [], sse = /^\s*(?:data|event|id|retry):/.test(t.slice(0, 200)), led = new Map(); let said = '';
  const list = () => { const l = [...led.values()]; return `“${l.slice(0, 2).join('”, “')}”${l.length > 2 ? ` and ${(l.length - 2).toLocaleString('en-US')} more` : ''}`; };
  for (const l of t.split('\n')) {
    if (!l.trim()) continue;
    if (sse) { const m = /^data: ?(?=[[{])/.exec(l); if (m && !/^data: ?\[DONE\]/.test(l)) out.push(l.slice(m[0].length).trimEnd()); else if (!/^(?:data: ?\[DONE\]\s*$|event:|id:|retry:|:)/.test(l)) return null; else if (l.startsWith('event:')) { const w = l.slice(6).trim(); if (!led.has(w)) led.set(w, short(w)); } continue; }
    const m = NAME_BEFORE.exec(l), s = m ? l.slice(m[0].length).trimEnd() : stamped(l, true)?.text; if (!s) return null;
    const lead = l.slice(0, l.trimEnd().length - s.length), w = lead.replace(STAMP, '').replace(/ \d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)\s*$/, '').trim(); if (!led.has(w)) led.set(w, short(lead));
    said ||= short(lead); out.push(s);
  }
  return out.length > 1 && out.every(parses) ? { text: out.join('\n'), what: sse ? `the event stream’s marks (“data:” and the like)${led.size ? `, with its events’ names (${list()}),` : ''}` : led.size > 1 ? `what stood before each line, not the same on all (${list()}),` : `the log’s start (“${said}”) before each line`, lines: true } : null;
}
// (one value over several lines, the same name or a time before each: GitHub Actions' raw log, docker compose's of a program that prints
// its JSON indented -- YAML with a problem a line, and nothing said)
const LED = /^((?:(?=[\w.-]*[A-Za-z])[\w.-]{1,100} +\||\[pod\/[^\]\n]{1,200}\])(?: |(?=\r?$)))?(?:\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)(?: |(?=\r?$)))?/;
function ledLines(t) {
  if (t.length > 4 << 20) return null;
  const out = []; let name = null, said = '';
  for (const l of t.split('\n')) {
    if (!l.trim()) continue;
    const m = LED.exec(l), w = (m[1] || '').trim(); if (!m[0] || (name !== null && w !== name)) return null;
    if (name === null) { name = w; said = short(m[0]); if (!/^\s*[[{]\s*$/.test(l.slice(m[0].length))) return null; }
    out.push(l.slice(m[0].length));
  }
  const s = out.join('\n'); return parses(s) ? { text: s, what: `the log’s start (“${said}”) before each line` } : null;
}
// (JSON in quotes, in a line of code or a command: JSON.parse('{…}'), CONFIG='{…}' of an .env, curl … -d '{…}' -- the text in them, by a
// shell's rules, or by JavaScript's. Its end is its own quote, with nothing but the code's end after it; a command goes on)
const QUOTED = /^\s*(?:(?:export\s+|((?:const|let|var)\s+))?[A-Za-z_]\w*\s*=\s*|((?:(?:const|let|var)\s+)?(?:[\w$.]+\s*=\s*)?(?:JSON\.parse|json\.loads)\s*\(\s*)|(?:-d|--data(?:-raw|-binary)?|--json)\s+)(\$?)(['"`])(?=\s*[[{])/;
const BODY = /\s(?:-d|--data(?:-raw|-binary|-ascii)?|--json)(?:\s+|=)()()(\$?)(['"])(?=\s*[[{])/, CURL = /^\s*(?:[$%>]\s+)?curl\s/, DATA = /\s(?:-d|--data(?:-\w+)*|--json)(?=[\s=@'"$]|$)/;
function quotedIn(t) {
  if (t.length > 4 << 20) return null;
  const curl = CURL.test(t.slice(0, 200)), m = (curl ? BODY : QUOTED).exec(t.slice(0, LEAD)); if (!m) return null;
  const q = m[4], js = !!(m[1] || m[2] || m[3]); let i = m.index + m[0].length, s = '';
  if (js || q !== "'") {
    const from = i; while (i < t.length && t[i] !== q) i += t[i] === '\\' ? 2 : 1; if (i >= t.length) return null;
    s = t.slice(from, i);
    if (js) { try { s = JSON.parse(`"${s.replace(/\\\r?\n|\\['`$]|\\[^]|["\n\r\t]/g, (x) => (x[0] !== '\\' ? JSON.stringify(x).slice(1, -1) : /[\r\n]/.test(x) ? '' : "'`$".includes(x[1]) ? x[1] : x))}"`); } catch { return null; } } else s = s.replace(/\\(["\\$`\n])/g, (x, c) => (c === '\n' ? '' : c));
  } else for (;;) { // (a shell's '…': '\'' and '"'"' in it are one ')
    const k = t.indexOf("'", i); if (k < 0) return null; s += t.slice(i, k); i = k;
    const n = t.startsWith("'\\''", k) ? 4 : t.startsWith("'\"'\"'", k) ? 5 : 0; if (!n) break; s += "'"; i = k + n;
  }
  // (s = '{"a": "x\\ny"}' -- a space at the =, no shell's: a line end to Python, Ruby and JavaScript, a backslash and an n to TOML. Not said which)
  if (!js && !curl && q === "'" && /\s=|=\s/.test(m[0]) && s.includes('\\\\')) return null;
  // (of a command: its one body, whole -- not '{"a": "'"$X"'"}', nor beside -d b=2 -- and no line of anything else below it: an answer, a second
  // command, a script's or a manual's other lines were gone, only the first 40 characters of all of it said)
  // (its other quoted arguments set aside: a header's " -d" is no body, jq's filter over several lines no other command. After a | or && at
  // a line's end the command goes on. A comment's apostrophe, "# it's one", opens no argument: a second command below it was
  // gone, unsaid)
  const bare = (x) => x.replace(/\\[^]|'[^']*'|"[^"\\]*(?:\\[^][^"\\]*)*"|(?<=\s)#[^\n]*/g, (q) => (q[0] === '\\' ? q : "''"));
  const rest = curl ? bare(t.slice(i + 1)) : t.slice(i + 1), z = curl ? rest.search(/(?<!(?:[\\^`|]|&&)[ \t]*\r?)\n/) : -1;
  if (curl ? /^[^\s;|&)>\\]/.test(rest) || DATA.test(bare(t.slice(0, m.index))) || DATA.test(z < 0 ? rest : rest.slice(0, z)) || (z >= 0 && /\S/.test(rest.slice(z))) : !(m[2] ? /^\s*\)\s*(?:;\s*)?$/ : /^\s*(?:[;\\]\s*)?$/).test(rest)) return null;
  return { text: s, what: curl ? `the command “${short(t.slice(0, 200))}” around its body` : `“${short(m[0])}…” around it` };
}
// (Repair's only: one whole value on every line with words before it, and after it or not: `web1 got {"a":1} ok` -- "could not
// read on at line 1, column 10" was all it said. Not of a line with two, nor a call's)
function midLines(t) {
  if (t.length > 4 << 20) return null;
  const out = []; let said = '';
  for (const l of t.split('\n')) {
    if (!l.trim()) continue;
    const k = l.search(/\{\s*["}]|\[\s*[{"]/), lead = l.slice(0, Math.max(k, 0)); if (k < 1 || !/\p{L}/u.test(lead) || /["}\]]|[(=]\s*$/.test(lead)) return null;
    let i = k, deep = 0; const re = /"(?:[^"\\]|\\.)*"|[[{}\]]/y;
    for (; i < l.length; i++) { re.lastIndex = i; const m = re.exec(l); if (!m) { if (l[i] === '"') return null; continue; } if (m[0][0] === '"') { i = re.lastIndex - 1; continue; } deep += '[{'.includes(m[0]) ? 1 : -1; if (!deep) break; }
    const v = l.slice(k, i + 1), after = l.slice(i + 1); if (deep || /["{}[\]]/.test(after) || !parses(v)) return null;
    said ||= short(`${lead.trim()} …${after.trim() ? ` ${after.trim()}` : ''}`); out.push(v);
  }
  if (out.length === 1) return { text: out[0], what: `the words around it (“${said}”)` };
  return out.length ? { text: out.join('\n'), what: `the words around the value on each line (“${said}”)`, lines: true } : null;
}
function* readings(t, valid) {
  const at = t.search(/\S/); if (at < 0) return;
  const c = t[at], first = t.slice(at, at + 400).split('\n', 1)[0];
  if (STAMP.test(first) || NAME_BEFORE.test(first) || /^(?:data|event|id|retry):/.test(first)) { const l = logLines(t); if (l) yield l; }
  { const l = ledLines(t); if (l) yield l; }
  // (Repair's only: members copied without their braces, or with one of them -- "a": 1, "b": 2 -- "Unexpected character ":""
  // was all it said. Only where that makes it JSON: a YAML of quoted keys is not one)
  if (!valid && c === '"' && /^"(?:[^"\\\n]|\\.)*"\s*:/.test(t.slice(at, at + 4096))) {
    const s = t.trim().replace(/,$/, '');
    yield { text: `{\n${s}\n}`, did: 'the braces { } it lacked put around it', members: true };
    yield { text: `{\n${s}`, did: 'the opening { it lacked put before it', members: true };
  }
  if (c === '{' || c === '"' || (c === '[' && !STAMP.test(first) && !PROMPT.test(first))) return; // (JSON's own start)
  if (/^[\u200b-\u200d\u2060\u00ad]/.test(first)) yield { text: t.replace(/^[\s\u200b-\u200d\u2060\u00ad]+/, ''), what: 'the characters not seen (zero-width) before it' };
  if (/^(?:[>|\u2502+]|\d+\s*[.:|)\u2502]?)\s*[[{]/.test(first)) { const p = linePrefix(t), w = p ? /^[ \t]*/.exec(p.text)[0] : ''; if (p) yield { text: w && p.text.split('\n').every((l) => !l.trim() || l.startsWith(w)) ? p.text.replace(/^[ \t]+/gm, (s) => s.slice(w.length)) : p.text /* (the space after each number too) */, what: p.did.replace(/ taken off$/, '') }; }
  { const s = quotedIn(t); if (s) yield s; }
  // (a console's marks -- Chrome's ▶, the "(3) " it puts before every list, "app.js:12 " --, Jupyter's Out[3]:, Elixir's %, while(1);)
  { const m = /^(?:[\u25b6\u25bc\u25b8\u25be\u25ba]\ufe0f?\s*(?:\(\d+\)\s*)?|\(\d+\)\s+(?=\[)|(?:VM\d+|[\w.-]+\.js):\d+(?::\d+)?\s+|Out\[\d+\]:\s*|%(?=[\w.]*\{)|(?:while\s*\(1\)|for\s*\(;;\))\s*;\s*)(?=[[{(A-Z])/.exec(first); if (m) yield { text: t.slice(at + m[0].length).trimEnd(), what: `“${short(m[0])}” before it` }; }
  { const a = assigned(t); if (a) yield { text: a.text.trimEnd(), what: a.did.replace(/ left out$/, '') }; }
  { const s = stamped(t); if (s) yield s; }
  // (Python's logging, a value on every line: "Unexpected character ":" at line 1, column 5" was all Repair said)
  // (to 200 KB: values one a line, no commas between, are read with size squared: 1 MB took 11 s)
  if (!valid && t.length < 200000) {
    const LOG = /^(?:DEBUG|INFO|WARN|WARNING|ERROR|CRITICAL):[\w.]+:\s*(?=[[{])/, m = LOG.exec(first), ls = m ? t.trim().split('\n') : [];
    if (ls.length > 1 && ls.every((l) => !l.trim() || LOG.test(l))) yield { text: ls.map((l) => l.replace(LOG, '')).join('\n'), what: `the log’s start (“${short(m[0])}”) before each line` };
  }
  // (Python's prompt and its logging's start, console.log's mark of an object that holds itself, a class's name, a defaultdict's call:
  // INFO:root:{'a': 1} and defaultdict(<class 'int'>, {'a': 1}) are a YAML key and a text with no problem, and Repair refused them)
  {
    const m = /^(?:>>>\s+|(?:DEBUG|INFO|WARN|WARNING|ERROR|CRITICAL):[\w.]+:\s*|<ref \*\d+>\s+)(?=[[{(A-Z])/.exec(first) || (!valid && /^[A-Z][\w$]*\s+(?=\{)/.exec(first));
    if (m) yield { text: t.slice(at + m[0].length), what: `“${short(m[0])}” before it` };
    const f = /^defaultdict\((?:<[^>\n]*>|[\w.]+), (?=\{)/.exec(first), s = f && t.trimEnd();
    if (f && s.endsWith('})')) yield { text: s.slice(at + f[0].length, -1), what: `the ${short(f[0])} … ) around it` };
  }
  yield* blocks(t, valid);
  if (!valid) { const l = midLines(t); if (l) yield l; }
}
// a pasted text: { text, what } where JSON as it stands is left, else null
export function jsonAround(t) {
  if (t.length > MAX) return null;
  for (const r of readings(t, true)) if ((r.lines || parses(r.text)) && !(r.block && !r.text.includes('"') && csvShape(t))) return { text: r.text, what: r.what, ...(r.keys && { keys: true }) }; // (a table's row of [1,2,3]; one that cuts {"a": 1, "b": 2} at its comma is none)
  return null;
}
// a file's or a link's text, shown as it is: what a paste would have opened (un: main.js unwrapPasted), said with the way to it, or ''.
// yaml: it was read as YAML; broken: with an error in it, so that Repair runs. Repair reads the same things around JSON as a paste, but for
// words around a code fence, a call by a dotted name, and lines of keys and values (keys: a YAML document's, to it)
export function insideSaid({ text, what, keys = false }, yaml = false, broken = true) {
  const whole = parses(text) || (/^\s*[[{][^\n]*\n\s*\S/.test(text) && text.trim().split('\n').every(parses)); if (!whole) return '';
  const repair = broken && !keys && !(yaml ? /code fence around it$|^the \)\]\}|\( … \) call around it$/ : /^the words[^]* code fence around it$|^the [\w$]+\.[\w$.]+\( … \) call/).test(what);
  return `this text holds JSON, with ${what.replace(/,$/, '')} — ${repair ? 'Repair leaves that out' : `copy the text, New, then paste it: a paste leaves that out${yaml ? ', and opens it as JSON' : ''}`}`;
}
// for Repair, one: its repair of a text. { error } when nothing was around it
export function repairAround(t, one) {
  if (t.length > MAX) return { error: 'too large' };
  const all = [...readings(t, false)], rows = all.find((r) => r.lines);
  if (rows) return { text: `[\n${rows.text.replace(/\n/g, ',\n')}\n]`, note: {}, did: [`${rows.what} left out`, `${rows.text.split('\n').length.toLocaleString('en-US')} values, one a line, became one array`] };
  for (const r of all) if (parses(r.text)) return { text: r.text, note: {}, did: [r.did || `${r.what} left out`] };
  if (t.length <= 2e6) for (const r of all) if (!r.members) {
    const q = one(r.text); if (q.error || !parses(q.text) || (/^\s*\[/.test(q.text) && !/^\s*\[/.test(r.text) && strays(q.text))) continue; // ("a = {…}\nb = {…}" was [{…}, "b =", {…}] here still)
    const did = [`${r.what} left out`, ...(q.did || [])]; if (q.emptyAt != null) { delete q.emptyAt; did.push('check the empty element (,,) it had'); }
    return { ...q, did };
  }
  return { error: 'nothing around JSON here' };
}
