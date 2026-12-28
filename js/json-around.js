// JSON with something around it, as it is on a clipboard: words before and
// after it, line numbers or "> " before each line, a shell's prompt and command,
// HTTP headers, a log line's time, "const x = ". Pasted, it was YAML with
// problems ("Here is the JSON:" is a key), and Repair refused YAML.
// A paste takes a reading only where what is left is JSON as it stands. No
// YAML is lost by it: a { or [ at the margin, below a line of text no deeper
// than it, is no YAML -- a flow value stands deeper than its key -- but after
// "---", comments, a tag or an anchor alone, which are left as they are.
// Repair takes one also when the rest needs repair. What was left out is said.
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
function stamped(t) {
  const m = STAMP.exec(t.slice(0, 256)); if (!m) return null;
  const j = t.slice(m[0].length, m[0].length + 300).search(/\{|\[(?=\s*[{"])/); if (j < 0) return null;
  const lead = t.slice(0, m[0].length + j), more = lead.slice(m[0].length).trim();
  // ("2026-12-27 10:00:00: {"a": 1}" is a YAML key -- "INFO app:" and "app[42]:" after the time are a log's)
  if (/["\n]/.test(lead) || (/:$/.test(lead.trim()) && !/\[\d+\]:$/.test(more) && !LEVEL.test(more))) return null;
  return { text: t.slice(lead.length).trimEnd(), what: `“${short(lead)}” before it` };
}
// (a value on lines of its own, from a { or [ at the margin to the last line that ends in one)
function* blocks(t, valid) {
  const from = Math.max(0, t.length - TAIL); let z = -1;
  for (const m of t.slice(from).matchAll(/[\]}](?=[ \t]*%?[ \t]*\r?$)/gm)) z = from + m.index + 1; // (%: zsh's mark for no line end)
  if (z < 0) { if (valid) return; z = t.length; } // (cut off)
  const after = linesSaid(t.slice(z).replace(/^[ \t]*%/, ''), valid); if (!after) return;
  const re = /^([ \t]*)[[{](?![{%])/gm, head = t.slice(0, LEAD + 256); let k = 0, m;
  while ((m = re.exec(head)) && m.index <= LEAD && k++ < 5) {
    const lead = t.slice(0, m.index); if (!lead.trim() || m.index >= z) continue;
    if (lead.split('\n').some((l) => l.trim() && /^[ \t]*/.exec(l)[0].length < m[1].length)) continue; // (deeper than a line before it: a YAML key's value)
    const before = linesSaid(lead, valid); if (!before || !before.length) continue;
    const said = [...before, ...after];
    yield { text: t.slice(m.index, z), what: `${said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}` : said[0]} ${after.length ? 'around' : 'before'} it`, block: true };
  }
}
function* readings(t, valid) {
  const at = t.search(/\S/); if (at < 0) return;
  const c = t[at], first = t.slice(at, at + 400).split('\n', 1)[0];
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
}
// a pasted text: { text, what } where JSON as it stands is left, else null
export function jsonAround(t) {
  if (t.length > MAX) return null;
  for (const r of readings(t, true)) if (parses(r.text) && !(r.block && !r.text.includes('"') && csvShape(t))) return { text: r.text, what: r.what }; // (a table's row of [1,2,3]; one that cuts {"a": 1, "b": 2} at its comma is none)
  return null;
}
// for Repair, one: its repair of a text. { error } when nothing was around it
export function repairAround(t, one) {
  if (t.length > MAX) return { error: 'too large' };
  const all = [...readings(t, false)];
  for (const r of all) if (parses(r.text)) return { text: r.text, note: {}, did: [r.did || `${r.what} left out`] };
  if (t.length <= 2e6) for (const r of all) if (!r.members) {
    const q = one(r.text); if (q.error || !parses(q.text) || (/^\s*\[/.test(q.text) && !/^\s*\[/.test(r.text) && strays(q.text))) continue; // ("a = {…}\nb = {…}" was [{…}, "b =", {…}] here still)
    const did = [`${r.what} left out`, ...(q.did || [])]; if (q.emptyAt != null) { delete q.emptyAt; did.push('check the empty element (,,) it had'); }
    return { ...q, did };
  }
  return { error: 'nothing around JSON here' };
}
