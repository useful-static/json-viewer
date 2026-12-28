// What copying puts around, before or into JSON, taken off before Repair:
// line numbers or "> " before every line, &quot; for ", \" for ", the words
// around it, "const x = ", a page's "Show more" on a line, a terminal's line
// ends at its width, characters not seen. The repairer refused these, or read
// them as values, unsaid: ["json", {…}], {"&quot;a&quot;": 1}.
// Each is taken when what is left is JSON as it stands; those that cannot be
// a value's (sure) also when the rest still needs Repair, and the words around
// it when nothing else repaired the text. What was left out is said.
const parses = (s) => { if (!/^\s*[[{]/.test(s)) return false; try { JSON.parse(s); return true; } catch { return false; } };
const short = (s) => { const w = s.trim().replace(/\s+/g, ' '); return w.length > 40 ? w.slice(0, 40) + '…' : w; };
const ENTITY = { quot: '"', '#34': '"', '#x22': '"', '#39': "'", '#x27': "'", apos: "'", lt: '<', gt: '>', nbsp: ' ', amp: '&' };

// (the first quote from the first bracket on: whether the text's own quotes are written as &quot; or \" -- in
// {'a': 'x &quot;y&quot;'} and {'re': '\\d \"'} they are a value's characters)
const firstQuote = (t, re) => { const i = t.search(/[[{]/), m = i < 0 ? null : /["'`\u201c\u2018\u00b4]|\\"|&(?:quot|#34|#x22|#39|#x27|apos);/i.exec(t.slice(i)); return !m || re.test(m[0]); };
// characters not seen, outside strings: between two marks of JSON's own. (Next to a letter it may be a value's, in quotes
// of another kind: 'می‌خواهم' and an emoji of a family lost theirs)
// (but before or after a key without quotes: {​name: 1} was a key of that character and "name", unsaid)
const bareKey = (a, b) => (/[{,\n]\s*$/.test(a) && /^[A-Za-z_$][\w$-]*\s*:/.test(b)) || (/[{,\n]\s*[A-Za-z_$][\w$-]*$/.test(a) && /^\s*:/.test(b));
// (not in a value in quotes of another kind, open on its line: 'x, ​note: y' lost its own. Is the character at i such a quote -- not
// an apostrophe in a word, nor \'? Counted on the way, past "…": one ' in a value before it, "5' 11", was a quote open)
const otherQuote = (t, i, c) => (c === 39 || c === 96 || (c >= 0x2018 && c <= 0x201d)) && t[i - 1] !== '\\' && ((/['`\u2018\u201c]/.test(t[i]) && !/[A-Za-z\d]/.test(t[i - 1] || '')) || (/['`\u2019\u201d]/.test(t[i]) && !/[A-Za-z\d]/.test(t[i + 1] || '')));
function unseen(t) {
  if (!/[\u200b-\u200d\u2060\u00ad]/.test(t)) return null;
  const isUnseen = (c) => (c >= 0x200b && c <= 0x200d) || c === 0x2060 || c === 0xad;
  let out = '', last = 0, n = 0, other = false;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 10) other = false; else if (otherQuote(t, i, c)) other = !other;
    if (c === 34) { for (i++; i < t.length && t.charCodeAt(i) !== 34; i++) if (t.charCodeAt(i) === 92) i++; } else if (isUnseen(c)) {
      let j = i + 1; while (j < t.length && isUnseen(t.charCodeAt(j))) j++;
      const a = t.slice(Math.max(0, i - 6), i), b = t.slice(j, j + 6);
      if (/(?:^|[\s[\]{},:"'`\u201d\u2019\d]|\b(?:true|false|null))$/.test(a) && /^(?:$|[\s[\]{},:"'`\u201c\u2018\d-]|(?:true|false|null)\b)/.test(b) && !(/\d$/.test(a) && /^\d/.test(b)) || (!other && bareKey(t.slice(Math.max(0, i - 64), i), t.slice(j, j + 64)))) { out += t.slice(last, i); last = j; n += j - i; }
      i = j - 1;
    }
  }
  return n ? { text: out + t.slice(last), did: `${n === 1 ? 'a character' : `${n.toLocaleString('en-US')} characters`} not seen (zero-width) taken out`, sure: true } : null;
}
// the same mark before every line: numbers that count up, > or | , a diff's +
function linePrefix(t) {
  const ls = t.split('\n'), full = ls.filter((l) => l.trim());
  if (full.length < 2) return null;
  const quote = /^[ \t]*([>|\u2502+])(?: |(?=[\t[\]{}"+>|\u2502]|\s|$))/, m0 = quote.exec(full[0]);
  if (m0) { const out = ls.map((l) => { if (!l.trim()) return l; const m = quote.exec(l); return m && m[1] === m0[1] ? l.slice(m[0].length) : null; }); return out.includes(null) || !out.some((l) => /[[{]/.test(l)) ? null : { text: out.join('\n'), did: `the “${m0[1]}” before each line taken off`, sure: true }; }
  let n = null; const out = [];
  for (const l of ls) {
    if (!l.trim()) { out.push(l); if (n !== null) n++; continue; }
    const m = /^\s*(\d+)(?:\s*[.:|)\u2502])?(?=[\s[\]{}"]|$)/.exec(l); if (!m) return null;
    const k = +m[1]; if (n !== null && k !== n && k !== n - 1) return null; // (blank lines counted, or not)
    n = k + 1; out.push(l.slice(m[0].length));
  }
  return full.length > 2 && /^\s*[[{]/.test(out.find((l) => l.trim())) ? { text: out.join('\n'), did: 'the line numbers taken off', sure: true } : null;
}
function entities(t) {
  if (t.includes('"') || !/&(?:quot|#34|#x22);/i.test(t) || !firstQuote(t, /^&/)) return null;
  // (every number: &#8364; is €. A name not in the table stays as written, and is named: "caf&eacute;" was said as read)
  const left = /&(?!(?:quot|apos|lt|gt|nbsp|amp);)[a-z][a-z\d]*;/i.exec(t), chr = (n) => (n > 31 && n < 0x110000 && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : null);
  return { text: t.replace(/&(quot|apos|lt|gt|nbsp|amp|#\d{1,7}|#x[\da-f]{1,6});/gi, (m, e) => ENTITY[e.toLowerCase()] ?? chr(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) ?? m), did: 'HTML’s &quot; and the like read as their characters' + (left ? ` — but ${left[0]}, kept as written` : ''), sure: true };
}
function escaped(t) {
  const s = t.trim().replace(/^"(?=\s*[[{])/, '').replace(/([\]}]\s*)"$/, '$1');
  if (!/^[[{]/.test(s) || !/\\["n]/.test(s) || /(?:^|[^\\])(?:\\\\)*"/.test(s) || !firstQuote(s, /^\\/)) return null;
  try { return { text: JSON.parse('"' + s.replace(/[\u0000-\u001f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '"'), did: 'its \\" read as " (JSON escaped inside a string)', sure: /\\"/.test(s) }; } catch { return null; }
}
const ASSIGN = /^\s*(?:json[5cl]?[ \t]*\n|(?:export\s+default|return|module\.exports\s*=|(?:(?:export\s+)?(?:const|let|var)\s+)?[A-Za-z_$][\w$.]*(?:\s*:\s*[\w<>[\],](?:[\w<>[\], ]*[\w<>[\],])?)?\s*=))\s*(?=[[{])/i;
function assigned(t) {
  const m = ASSIGN.exec(t); if (!m) return null;
  return { text: t.slice(m[0].length).replace(/;\s*$/, ''), did: `“${short(m[0])}” before it left out`, sure: true, solo: /[=]\s*$/.test(m[0]) }; // (solo: "a = {…}\nb = {…}" was [{…}, "b =", {…}])
}
// (words: no quote, no brace, no list of its own, no "key: value,", no 'key': nor a comma first -- a piece of the document
// is not words. Nor 20,000 characters: each ":" of one long line looked for a comma to its end, 300 KB took minutes)
const words = (s) => s.length < 20000 && !/["{}`]|\[[^\]]*[,'[]|\[\s*(?:[-\d.]+\s*)?\]|(?:^|[^:])\/[/*]|^\s*[#,]|['\u2019\u201d]\s*:|[\w$]\s*:\s*[^\n]*,/.test(s) && /[A-Za-z\u0080-\uffff$>]/.test(s);
function around(t) {
  const out = [], z = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')) + 1; if (!z) return out;
  const tail = t.slice(z); if (tail.trim() && !words(tail)) return out;
  for (let i = 0, k = 0; i < z && k < 5; i++) {
    if (t[i] === '"') break;
    if (t[i] !== '{' && t[i] !== '[') continue;
    k++; const lead = t.slice(0, i); if ((lead.trim() && !words(lead)) || (!lead.trim() && !tail.trim()) || /\($/.test(lead.trim())) continue;
    const said = [lead, tail].filter((x) => x.trim()).map((x) => `“${short(x)}”`).join(' and ');
    out.push({ text: t.slice(i, z), did: `the words around it (${said}) left out`, again: k === 1, tail: !!tail.trim(), solo: true });
  }
  return out;
}
// lines that are no part of it, "Show more": up to 3, and only where JSON is left
function foreign(t) {
  const ls = t.split('\n'), at = [];
  for (let i = 0; i < ls.length; i++) if (/[A-Za-z]/.test(ls[i]) && !/["'{}[\]:,\\/#]/.test(ls[i]) && !/^\s*(?:true|false|null|True|False|None|undefined|NaN|-?Infinity)\s*$/.test(ls[i])) { if (at.length === 3 || !/\S\s+\S/.test(ls[i])) return null; at.push(i); /* (a word alone may be a value, its quotes gone) */ }
  if (!at.length) return null;
  // (values without their quotes, not words from elsewhere: first in a list, after a colon, or all there is in its braces)
  for (const i of at) { let a = i - 1, b = i + 1; while (a >= 0 && (at.includes(a) || !ls[a].trim())) a--; while (b < ls.length && (at.includes(b) || !ls[b].trim())) b++; if (/[[:]\s*$/.test(ls[a] || '[') || (/\{\s*$/.test(ls[a]) && /^\s*\}/.test(ls[b] || '}'))) return null; }
  return { text: ls.filter((_, i) => !at.includes(i)).join('\n'), did: `the line${at.length > 1 ? 's' : ''} ${at.map((i) => `“${short(ls[i])}”`).join(', ')} left out` };
}
// a terminal's width: each line that long goes on in the next
function hardWrap(t) {
  const ls = t.split('\n'); let w = 0; for (const l of ls) if (l.length > w) w = l.length;
  if (ls.length < 2 || w < 40 || w > 1000) return null;
  // (one break alone may be a string's own: only at a width terminals have)
  if (ls.filter((l) => l.length === w).length < 2 && ![72, 76, 80, 100, 120, 132, 160].includes(w)) return null;
  let out = ''; ls.forEach((l, i) => { out += l + (i === ls.length - 1 || l.length === w ? '' : '\n'); });
  // (rows of numbers, equally long, the comma between them missing -- "…, 1008\n1009, …" was 10081009: each break between
  // two digits, or before the list's end, and a list with a comma put there)
  const digits = (l, i) => /\d$/.test(l) && /^\d/.test(ls[i + 1]);
  if (ls.every((l, i) => i === ls.length - 1 || l.length !== w || digits(l, i) || /^\s*[\]}]/.test(ls[i + 1])) && parses(ls.map((l, i) => (i < ls.length - 1 && l.length === w && digits(l, i) ? l + ',' : l)).join('\n'))) return null;
  return { text: out, did: `lines broken at ${w} characters joined again` };
}

// (a table's cell, as Excel and every CSV writes JSON: "{""a"":1}" -- "could not read on at line 1, column 4")
function cell(t) {
  const s = t.trim(); if (!/^"\s*[[{]/.test(s) || !s.endsWith('"') || !s.includes('""')) return null;
  const b = s.slice(1, -1); return b.replace(/""/g, '').includes('"') ? null : { text: b.replace(/""/g, '"'), did: 'the quotes of a table’s cell taken off, its "" read as "', sure: true };
}
// (a terminal's colours, in a saved log or jq -C's output)
function colours(t) {
  if (!t.includes('\u001b[')) return null; let n = 0; const text = t.replace(/\u001b\[[\d;]*[mK]/g, () => { n++; return ''; });
  return n ? { text, did: `${n === 1 ? 'a colour code' : `${n.toLocaleString('en-US')} colour codes`} of a terminal taken out`, sure: true } : null;
}
export { linePrefix, assigned, short, strays }; // (js/json-around.js: the same, before a paste is read)
// (how many brackets a text starts with: one more after its repair, and it was several values, "a = {…}\nb = {…}")
const opens = (s) => /^[[{]*/.exec(s.slice(0, 1000).replace(/\s+/g, ''))[0].length;
// (words between them became values -- not two documents alone, after "Response:": those are an array, as without the words)
const strays = (s) => { try { const v = JSON.parse(s); return !Array.isArray(v) || v.some((x) => x === null || typeof x !== 'object'); } catch { return true; } };
export function repairWrapped(t, one, deep = 0) {
  if (t.length > 32 << 20) return one(t);
  { const m = /^([^]*[\]}])[ \t]*%\s*$/.exec(t.length < 1e6 ? t.slice(-200) : ''); if (m && /^\s*[[{]/.test(t)) { const s = t.slice(0, t.lastIndexOf('%')); if (parses(s)) return { text: s, note: {}, did: ['the % after it (zsh’s mark for no line end) left out'] }; } }
  const all = [colours(t), cell(t), unseen(t), linePrefix(t), entities(t), escaped(t), assigned(t), ...around(t), foreign(t), hardWrap(t)].filter((w) => w && w.text !== t);
  for (const w of all) if (parses(w.text)) return { text: w.text, note: {}, did: [w.did] };
  // (one inside another: "> " before lines of &quot;. Cut off with words after it: those are inside it, not words)
  const taken = (w) => { const r = deep < 2 ? repairWrapped(w.text, one, deep + 1) : one(w.text); if (r.error || (w.solo && (r.docs > 1 || opens(r.text) > opens(w.text)) && strays(r.text)) || (w.tail && (r.cutOff || (r.note && r.note.cut)))) return null; const did = [w.did, ...(r.did || [])]; if (r.emptyAt != null) { delete r.emptyAt; did.push('check the empty element (,,) it had'); } return { ...r, did }; };
  for (const w of all) if (w.sure) { const r = taken(w); if (r) return r; }
  const r = one(t); if (!r.error || t.length > 2e6) return r;
  for (const w of all) if (w.again) { const q = taken(w); if (q && !q.docs) return q; }
  return r;
}
