// Repair of a JSON Lines document (worker.js jsonlToJson: its lines as one
// array, a broken line kept as its text): each broken line on its own. As one
// text, a single line cut inside a key failed the whole, and a cut line took
// in the line after it. A good line's characters are not touched; a line that
// cannot be mended stays as it is, its text, and is named.
import { valueEnd, separatorAt, lineWhole, isOpenLine, decodes } from './jsonl-lines.js';

const parses = (s) => { try { JSON.parse(s); return true; } catch { return false; } };
const COMMENT = /^\s*(?:\/\/|#(?:\s|$)|\/\*[^]*\*\/\s*$)/;
// (what the repairer changed in a line, in words: summed over the lines)
export const SAID = { comments: 'comments taken out', nan: 'NaN and Infinity became strings', undef: 'undefined became null', python: 'Python\'s True, False and None became true, false and null', mongo: 'MongoDB types became plain strings and numbers', ellipsis: 'a "..." placeholder taken out', badNums: 'a number JSON does not allow written as the repairer read it' };
const SAID2 = { escapes: 'a backslash before a character JSON does not escape kept as text', hex: 'a hex number (0x…) written in decimal', tuples: 'a Python tuple became an array', hashes: 'comments taken out', emptyAt: 'an empty element (,,) read — check it' };

// The item a value begun at item n ends in, when the lines as they stand are that one value; 0: none within 100 lines
// (nor past 50 million characters looked at in all: 1,000 rows cut off, each read on over the 100 after it)
let looked = 0;
function wholeTo(items, n) {
  let d = 0;
  for (let k = n; k < items.length && k < n + 100; k++) {
    const l = items[k].body; if ((looked += l.length) > 5e7) return 0;
    for (let i = 0; i < l.length; i++) {
      const c = l.charCodeAt(i);
      if (c === 34) { for (i++; i < l.length && l.charCodeAt(i) !== 34; i++) if (l.charCodeAt(i) === 92) i++; if (i >= l.length) return 0; } // (a string open at its line's end: no JSON)
      else if (c === 123 || c === 91) d++; else if ((c === 125 || c === 93) && --d < 0) return 0;
    }
    if (!d) return k > n && parses(items.slice(n, k + 1).map((x) => x.body.trim()).join(' ')) ? k : 0;
  }
  return 0;
}

// t: the array's text. one(line) -> { text, note, did, cutOff… } | { error };
// split(line): the whole values side by side in it, or null.
// out: { notLines } when the values are no longer one a line, { error } when
// no line could be mended, or { text, lines }
// texts: a line that cannot be mended is its text, a JSON string at its place (Diff's second document: compared so)
export function repairLines(t, one, split, texts = false) {
  const ls = t.split('\n'); let a = 0, z = ls.length - 1;
  while (a <= z && !ls[a].trim()) a++;
  while (z > a && !ls[z].trim()) z--;
  const head = a <= z && /^\s*\[/.exec(ls[a]);
  if (!head || !ls[z].trimEnd().endsWith(']')) return { notLines: true };
  const own = z > a && ls[z].trim() === ']'; // (the "]" on a line of its own, as the page puts it)
  const lastLine = own ? z - 1 : z;
  ls[a] = ls[a].slice(head[0].length); if (!own) ls[z] = ls[z].trimEnd().slice(0, -1);
  const items = []; let prev = null;
  for (let i = a; i <= lastLine; i++) {
    let l = ls[i]; if (!l.trim()) continue;
    if (prev && l[0] === ',' && (prev.open || prev.k < 0)) l = l.slice(1);
    const it = { i, open: isOpenLine(l) && decodes(l), raw: l, body: l, k: -1 };
    it.led = ls[i][0] === ','; // (the comma before it stands at its own start)
    if (it.open) it.body = JSON.parse(l + '"');
    else {
      const cr = l.endsWith('\r') ? 1 : 0, s = cr ? l.slice(0, -1) : l; it.k = separatorAt(s);
      if (it.k >= 0) it.body = s.slice(0, it.k) + s.slice(it.k + 1) + (cr ? '\r' : '');
      if (!parses(it.body)) { if (!lineWhole(s)) return { notLines: true }; it.bad = true; } // (a value typed over several lines)
    }
    items.push(prev = it);
  }
  // (a kept line's own CR, in its text: put back where the other lines have theirs, or none is left to say -- the editor's are LF)
  const raw = items.filter((x) => !x.open), keepCr = !raw.length || raw.some((x) => x.body.endsWith('\r'));
  const r = { total: items.length, broken: 0, mended: 0, comments: 0, split: 0, cut: 0, commas: 0, joined: 0, leftN: 0, left: [], did: [] }, did = new Map();
  // (the comma between two good lines taken out: place() puts it back, and "no line has a fault Repair can mend" was said)
  // (not one at the next line's start, nor for a comment line: "a comma missing" was said of texts that lacked none)
  items.filter((x) => !(x.bad && COMMENT.test(x.body))).forEach((x, k, l) => { const y = l[k + 1]; if (y && !y.led && !x.open && x.k < 0 && x.body.trim()) r.commas++; });
  const say = (m) => did.set(m, (did.get(m) || 0) + 1);
  const mend = (b) => { // one line's text -> its lines, or the reason why not
    const vals = split(b), parts = vals && vals.length > 1 ? vals : [b], out = [], notes = [];
    for (const p of parts) {
      if (parses(p)) { out.push(p); continue; }
      if (/^\s*"(?:[^"\\]|\\.){0,1000}"\s*:/.test(p) && parses(`{${p}`)) { out.push(`{${p}`); say('the opening { it lacked put before it'); continue; }
      const q = one(p); if (q.error) return q.error;
      const u = q.text.replace(/[ \t\r]*\n[ \t\r]*/g, ' '); // (no raw line end is inside a string of it)
      const s = p.trimStart()[0];
      if (!parses(u) || q.docs > 1 || ('{['.includes(s) && u.trimStart()[0] !== s)) return 'not one JSON value';
      if (u.trimStart()[0] === '"' && !/["'`\u201c\u2018\u00b4]/.test(s)) return 'text, not JSON'; // (put in quotes, a record no one wrote)
      out.push(u); notes.push(q);
    }
    let cut = false;
    for (const q of notes) { if (q.cutOff || (q.note && q.note.cut)) cut = true; for (const m of q.did || []) say(m.replace(/ at line 1$/, '')); /* (the row's own line 1) */ for (const k in SAID) if (q.note && q.note[k]) say(SAID[k]); for (const k in SAID2) if (q[k] != null) say(SAID2[k]); }
    if (cut) r.cut++; if (parts.length > 1) r.split++;
    return out;
  };
  const out = ls.slice(0, a); let last = null, from = a; // last: { at, open, k }
  const place = (text, open, k) => {
    if (!last) text = head[0] + text; else if (last.open) text = ',' + text;
    else { const p = out[last.at], cr = p.endsWith('\r') ? 1 : 0, s = cr ? p.slice(0, -1) : p, e = last.k >= 0 ? last.k : valueEnd(s); out[last.at] = s.slice(0, e) + ',' + s.slice(e) + (cr ? '\r' : ''); }
    const shift = !last ? head[0].length : last.open ? 1 : 0;
    out.push(text); last = { at: out.length - 1, open, k: k >= 0 ? k + shift : -1 };
  };
  looked = 0;
  for (let n = 0; n < items.length; n++) {
    const it = items[n];
    for (; from < it.i; from++) out.push(ls[from]); // (blank lines, as they are)
    from = it.i + 1;
    // (one value over several lines, whole as they stand: each was mended or left alone, {"id":2,⏎"tags":[1]} two records)
    const e = it.open && /^\s*[[{]/.test(it.body) ? wholeTo(items, n) : 0;
    if (e) {
      const part = items.slice(n, e + 1), bad = part.filter((x) => x.open || x.bad).length;
      r.broken += bad; r.mended += bad; r.total -= part.length - bad; r.joined++;
      place(part.map((x) => x.body.trim()).join(' ') + (keepCr && it.body.endsWith('\r') ? '\r' : ''), false, -1);
      from = items[e].i + 1; n = e; continue;
    }
    if (!it.open && !it.bad) { place(it.body, false, it.k); continue; }
    r.broken++;
    const cr = it.body.endsWith('\r'), b = cr ? it.body.slice(0, -1) : it.body, end = cr && keepCr ? '\r' : '';
    if (COMMENT.test(b)) { r.comments++; r.mended++; out.push(end); continue; }
    const m = mend(b);
    if (Array.isArray(m)) { r.mended++; for (const x of m) place(x + end, false, -1); continue; }
    // (the comma that parts it from the next line, unseen behind a "/*" or a quote, is none of its text)
    if (texts) { const y = items[n + 1]; place(JSON.stringify(!it.open && it.k < 0 && y && !y.led ? b.replace(/,[ \t]*$/, '') : b) + end, false, -1); } else place(it.open ? it.raw : it.body, it.open, it.k); r.leftN++;
    if (r.left.length < 5) r.left.push({ line: out.length, why: m.replace(/ at line 1, column (\d+)/g, ' at column $1').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) });
  }
  // (each reason once, with its lines: five times the same advice filled half a phone)
  const why = new Map(); for (const x of r.left) { const k = x.why.replace(/ at column \d+/g, ''); (why.get(k) || why.set(k, []).get(k)).push(x); }
  const named = [...why.values()].map((l) => (l.length === 1 ? `line ${l[0].line.toLocaleString('en-US')} (${l[0].why})` : `lines ${l.map((x) => x.line.toLocaleString('en-US')).join(', ')} (${l[0].why.replace(/ at column \d+/g, '')})`)).join(', ') + (r.leftN > r.left.length ? ` and ${(r.leftN - r.left.length).toLocaleString('en-US')} more` : '');
  r.named = named;
  if (!r.broken && !r.commas) return { error: 'no line has a fault Repair can mend — see the problems listed' }; // (a line nested past the limit: "none of the 0 broken lines could be mended — ")
  if (!r.mended && !r.commas && !texts) return { error: `${r.broken === 1 ? 'the broken line' : `none of the ${r.broken.toLocaleString('en-US')} broken lines`} could${r.broken === 1 ? ' not' : ''} be mended — ${named}` };
  if (!last) return { error: 'no line holds a JSON value' };
  for (; from <= lastLine; from++) out.push(ls[from]);
  if (own) out.push(ls[z]); else if (last.open || out.length - 1 !== last.at) out.push(']'); else out[last.at] += ']';
  for (const [m, n] of did) { const w = n > 1 ? m.replace(/ \(“[^]*”\)/, '') : m, d = r.did.find((x) => x[0] === w); if (d) d[1] += n; else r.did.push([w, n]); }
  // (the keys cut off differ line by line: one entry, their number)
  const keys = r.did.filter((x) => x[0].startsWith('the last key, cut off')); if (keys.length > 1) r.did = r.did.filter((x) => !keys.includes(x)).concat([['the last key, cut off, left out', keys.reduce((s, x) => s + x[1], 0)]]);
  return { text: out.concat(ls.slice(z + 1)).join('\n'), lines: r };
}

// what is said after it
export function linesSaid(r, undo = '') {
  const n = (x) => x.toLocaleString('en-US'), good = r.total - r.broken;
  const inLines = (k) => (k > 1 ? ` in ${n(k)} lines` : '');
  const made = [r.cut && `${r.cut === 1 ? 'a line cut off is closed where it ends' : `${n(r.cut)} lines cut off are closed where they end`}, nothing taken from the next`, ...r.did.map(([m, k]) => m + inLines(k)), r.comments && `${r.comments === 1 ? 'a comment line' : `${n(r.comments)} comment lines`} taken out`, r.split && `${r.split === 1 ? 'a line' : `${n(r.split)} lines`} holding several values split, one a line`, r.joined && `${r.joined === 1 ? 'a value' : `${n(r.joined)} values`} over several lines put on one`].filter(Boolean).join('; ');
  const commas = r.commas && `${r.commas === 1 ? 'a comma' : `${n(r.commas)} commas`} missing between lines put in`;
  if (!r.broken) return `repaired — ${commas}${undo}`;
  if (commas) return linesSaid({ ...r, commas: 0 }, undo) + `; ${commas}`;
  return `${r.leftN ? 'repaired in part' : 'repaired'}, line by line — ${n(r.mended)} of ${n(r.broken)} broken line${r.broken === 1 ? '' : 's'} mended${good ? `, the ${good === 1 ? 'good one' : `${n(good)} good ones`} as ${good === 1 ? 'it was' : 'they were'}` : ''}${r.leftN ? `; ${n(r.leftN)} left as ${r.leftN === 1 ? 'it is' : 'they are'}: ${r.named}` : ''}${undo}${made ? ` (${made})` : ''}`;
}
