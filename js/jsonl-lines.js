import { hashText } from './json-parse.js';

// JSON Lines: one line's own shape, for the worker that makes the lines one
// array and for the page that writes them back as lines -- one scanner, so
// the comma one puts in is the comma the other takes out

// where a line's value ends: before a comment after it ("{…} // see [x"),
// the spaces before the comment left out, its brackets not counted
export function valueEnd(l) {
  let s = false;
  for (let i = 0; i < l.length; i++) {
    const c = l.charCodeAt(i);
    if (s) { if (c === 92) i++; else if (c === 34) s = false; continue; }
    if (c === 35 && hashText(l, i) < 0 && (/^(?:\s|$)/.test(l.slice(i + 1, i + 2)) || /(?:^|[\]}",:[{])\s*$/.test(l.slice(Math.max(0, i - 40), i)))) { while (i > 0 && /\s/.test(l[i - 1])) i--; return i; } // (a "#" comment, as the parser passes over it -- not {"color":#fff} nor {"at":Room #5}: such a line was kept as its text)
    if (c === 34) s = true; else if (c === 47 && (l.charCodeAt(i + 1) === 47 || l.charCodeAt(i + 1) === 42)) { while (i > 0 && /\s/.test(l[i - 1])) i--; return i; }
  }
  return l.length;
}

// a line's brackets all closed, and its strings: one not -- {"b": -- read the
// lines after it into itself
export function lineWhole(l) {
  let d = 0, s = false;
  for (let i = 0, e = valueEnd(l); i < e; i++) {
    const c = l.charCodeAt(i);
    if (s) { if (c === 92) i++; else if (c === 34) s = false; continue; }
    if (c === 34) s = true; else if (c === 123 || c === 91) d++; else if (c === 125 || c === 93) { if (--d < 0) return false; }
  }
  return d === 0 && !s;
}

// a line jsonlToJson (worker) kept as its text: a string from its first
// column never closed on it -- no line of JSON Lines is one
export function isOpenLine(l) {
  if (l[0] !== '"') return false;
  for (let i = 1; i < l.length; i++) { const c = l[i]; if (c === '\\') i++; else if (c === '"') return false; }
  return true;
}
export const decodes = (l) => { try { JSON.parse(l + '"'); return true; } catch { return false; } };

// where the comma between two lines is in the first, -1 for none: right
// after its value -- "{…}, // note", the comment after it ("{…} // note,"
// put it inside the comment: a problem of its own, and one more after)
export function separatorAt(l) {
  let k = valueEnd(l);
  while (k > 0 && /\s/.test(l[k - 1])) k--;
  return l[k - 1] === ',' ? k - 1 : -1;
}
