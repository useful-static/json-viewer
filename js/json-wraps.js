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

// characters not seen, outside strings
function unseen(t) {
  if (!/[\u200b-\u200d\u2060\u00ad]/.test(t)) return null;
  let out = '', last = 0, n = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 34) { for (i++; i < t.length && t.charCodeAt(i) !== 34; i++) if (t.charCodeAt(i) === 92) i++; } else if ((c >= 0x200b && c <= 0x200d) || c === 0x2060 || c === 0xad) { out += t.slice(last, i); last = i + 1; n++; }
  }
  return n ? { text: out + t.slice(last), did: `${n === 1 ? 'a character' : `${n.toLocaleString('en-US')} characters`} not seen (zero-width) taken out`, sure: true } : null;
}
// the same mark before every line: numbers that count up, > or | , a diff's +
function linePrefix(t) {
  const ls = t.split('\n'), full = ls.filter((l) => l.trim());
  if (full.length < 2) return null;
  const quote = /^[ \t]*([>|\u2502+])(?: |(?=[\t[\]{}"+>|\u2502]|\s|$))/, m0 = quote.exec(full[0]);
  if (m0) { const out = ls.map((l) => { if (!l.trim()) return l; const m = quote.exec(l); return m && m[1] === m0[1] ? l.slice(m[0].length) : null; }); return out.includes(null) ? null : { text: out.join('\n'), did: `the “${m0[1]}” before each line taken off`, sure: true }; }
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
  if (t.includes('"') || !/&(?:quot|#34|#x22);/i.test(t)) return null;
  return { text: t.replace(/&(quot|#34|#x22|#39|#x27|apos|lt|gt|nbsp|amp);/gi, (_, e) => ENTITY[e.toLowerCase()]), did: 'HTML’s &quot; and the like read as their characters', sure: true };
}
function escaped(t) {
  const s = t.trim().replace(/^"(?=\s*[[{])/, '').replace(/([\]}]\s*)"$/, '$1');
  if (!/^[[{]/.test(s) || !/\\["n]/.test(s) || /(?:^|[^\\])(?:\\\\)*"/.test(s)) return null;
  try { return { text: JSON.parse('"' + s.replace(/[\u0000-\u001f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '"'), did: 'its \\" read as " (JSON escaped inside a string)', sure: /\\"/.test(s) }; } catch { return null; }
}
const ASSIGN = /^\s*(?:json[5cl]?[ \t]*\n|(?:export\s+default|return|module\.exports\s*=|(?:(?:export\s+)?(?:const|let|var)\s+)?[A-Za-z_$][\w$.]*(?:\s*:\s*[\w<>[\], ]+)?\s*=))\s*(?=[[{])/i;
function assigned(t) {
  const m = ASSIGN.exec(t); if (!m) return null;
  return { text: t.slice(m[0].length).replace(/;\s*$/, ''), did: `“${short(m[0])}” before it left out`, sure: true };
}
// (words: no quote, no brace, no list of its own, no "key: value," -- a piece of the document is not words)
const words = (s) => !/["{}`]|\[[^\]]*[,'[]|\[\s*[-\d.]*\s*\]|(?:^|[^:])\/[/*]|^\s*#|[\w$]\s*:\s*[^\n]*,/.test(s) && /[A-Za-z\u0080-\uffff$>]/.test(s);
function around(t) {
  const out = [], z = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']')) + 1; if (!z) return out;
  const tail = t.slice(z); if (tail.trim() && !words(tail)) return out;
  for (let i = 0, k = 0; i < z && k < 5; i++) {
    if (t[i] === '"') break;
    if (t[i] !== '{' && t[i] !== '[') continue;
    k++; const lead = t.slice(0, i); if ((lead.trim() && !words(lead)) || (!lead.trim() && !tail.trim()) || /\($/.test(lead.trim())) continue;
    const said = [lead, tail].filter((x) => x.trim()).map((x) => `“${short(x)}”`).join(' and ');
    out.push({ text: t.slice(i, z), did: `the words around it (${said}) left out`, again: k === 1 });
  }
  return out;
}
// lines that are no part of it, "Show more": up to 3, and only where JSON is left
function foreign(t) {
  const ls = t.split('\n'), at = [];
  for (let i = 0; i < ls.length; i++) if (/[A-Za-z]/.test(ls[i]) && !/["'{}[\]:,\\/#]/.test(ls[i]) && !/^\s*(?:true|false|null|True|False|None|undefined|NaN|-?Infinity)\s*$/.test(ls[i])) { if (at.length === 3) return null; at.push(i); }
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
  return { text: out, did: `lines broken at ${w} characters joined again` };
}

export function repairWrapped(t, one) {
  if (t.length > 32 << 20) return one(t);
  const all = [unseen(t), linePrefix(t), entities(t), escaped(t), assigned(t), ...around(t), foreign(t), hardWrap(t)].filter((w) => w && w.text !== t);
  for (const w of all) if (parses(w.text)) return { text: w.text, note: {}, did: [w.did] };
  const taken = (w) => { const r = one(w.text); if (r.error) return null; const did = [w.did, ...(r.did || [])]; if (r.emptyAt != null) { delete r.emptyAt; did.push('check the empty element (,,) it had'); } return { ...r, did }; };
  for (const w of all) if (w.sure) { const r = taken(w); if (r) return r; }
  const r = one(t); if (!r.error || t.length > 2e6) return r;
  for (const w of all) if (w.again) { const q = taken(w); if (q && !q.docs) return q; }
  return r;
}
