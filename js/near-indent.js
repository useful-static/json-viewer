// A bracket at fault in a text set out by indentation, as JSON.stringify(x, null, 2) and every formatter write it: which one,
// and where, is plain there -- the line after a missing } stands further out than the lines it should follow, the one after a
// missing { further in. Read without it, {⏎  "a": {⏎    "b": 1⏎  "c": 2⏎} put c inside a ("the text ended early"), and a [
// left out failed. Strict JSON but for the brackets, every line where its bracket says, to three faults; anything else: null.
// out: { text, cut, did, undone } as nearJson's
const WORD = /-?\d[\d.eE+-]*|true\b|false\b|null\b/y;
const other = { '{': '}', '[': ']' };
export function byIndent(t) {
  if (!/^\s*[[{][ \t]*\r?\n[ \t]+\S/.test(t.slice(0, 2000))) return null;
  const n = t.length, nl = t.includes('\r\n') ? '\r\n' : '\n', put = [], did = [], stack = []; // (stack: { k, ind, pad, line, kid, kidPad })
  let i = 0, line = 1, from = 0, first = true, prev = '', end = 0, comma = 0; // (prev: '' , : [ v -- the last token; end: past the last value or bracket)
  const fix = (at, del, ins, what, ln = line) => { put.push([at, del, ins]); did.push(`${what} at line ${ln.toLocaleString('en-US')} (by the indentation)`); };
  const next = (j) => { while (j < n && (t[j] === ' ' || t[j] === '\t')) j++; return t[j]; };
  // (after j, on the empty line the bracket left if there is one, else on a line of its own)
  const own = (j, pad, s) => { const m = /^[ \t]*\r?\n[ \t]*(?=\r?\n)/.exec(t.slice(j, i)); if (m) return [j + m[0].length, 0, s]; return [j, 0, nl + pad + s]; };
  while (i < n) {
    const c = t[i];
    if (c === '\n') { line++; from = i + 1; first = true; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (put.length > 3) return null;
    const w = i - from; let top = stack[stack.length - 1];
    if (!top && prev) return null;
    let e = i; // (the token's end)
    if (c === '"') { for (e++; t[e] !== '"'; e++) { if (e >= n || t[e] === '\n') return null; if (t[e] === '\\') e++; } e++; }
    let key = false; if (c === '"') { let j = e; while (/\s/.test(t[j] || '')) j++; key = t[j] === ':'; }
    if (c === '}' || c === ']') {
      const same = c === other[top.k];
      // (a [ put in for a line further in alone, its ] not in the text either: that line is only set further in)
      if (first) for (let k = stack.length - 1; k >= 0 && stack[k].ind > w; k--) if (stack[k].mine) return null;
      if (first) {
        while (top && top.ind > w) { fix(...own(end, top.pad, other[top.k]), `a closing ${other[top.k]} left out put in`); stack.pop(); top = stack[stack.length - 1]; prev = 'v'; end = i; }
        if (!top || (top.ind === w && top.line === line)) return null;
        const right = c === other[top.k];
        if (top.ind < w || (!right && next(i + 1) === other[top.k])) { fix(i, 1, '', `a closing ${c} too many taken out`); i++; continue; }
        if (!right) fix(i, 1, other[top.k], `a closing ${c} put right, to ${other[top.k]},`);
      } else if (top.line === line) {
        if (!same) { if (next(i + 1) === other[top.k]) { fix(i, 1, '', `a closing ${c} too many taken out`); i++; continue; } fix(i, 1, other[top.k], `a closing ${c} put right, to ${other[top.k]},`); }
      } else { // (its opener on another line: closes nothing here. "x"], in an object: a [ missing before it as likely)
        if (c === ']' && top.k === '{') return null;
        fix(i, 1, '', `a closing ${c} too many taken out`); i++; continue;
      }
      stack.pop(); prev = 'v'; i++; end = i; first = false; continue;
    }
    if (top && (c === '[' || c === '{')) { const x = next(i + 1); if ((x === '}' || x === ']') && x !== other[c]) { fix(i, 1, '', `an opening ${c} too many taken out`); i++; continue; } } // ("[}," where "}," stood)
    if (first && top) {
      for (let k = stack.length - 1; k > 0 && stack[k].ind >= w; k--) if (stack[k].mine) return null;
      while (stack.length > 1 && w <= top.ind) { // (a line further out: what it stands beside is closed before it)
        const s = other[top.k];
        if (c === ',') fix(i, 0, s, `a closing ${s} left out put in`); else { const [a, d, x] = own(end, top.pad, s); fix(a, d, x + (prev === 'v' ? ',' : ''), `a closing ${s} left out put in`, line - 1); prev = ','; }
        stack.pop(); top = stack[stack.length - 1];
      }
      if (w <= top.ind) return null;
      if (c !== ',' && prev !== ':') {
        const kid = top.kid;
        // (a key where a list's first item should be, and a } closes it: the [ was a {)
        if (kid < 0 && top.k === '[' && key) { const z = new RegExp(`\\n[ \\t]{0,${top.ind}}([^ \\t\\r\\n])`, 'g'); z.lastIndex = i; if ((z.exec(t) || [])[1] === '}') { fix(end - 1, 1, '{', 'an opening [ put right, to {,', top.line); top.k = '{'; } }
        if (kid < 0 ? top.k === '[' && key : w > kid && prev === ',') { // (a line further in, or a key in a list: the opener before it)
          const s = key ? '{' : '[', at = kid < 0 ? end : comma, b = /\n([ \t]+)\r?\n[ \t]*$/.exec(t.slice(at, i)), pad = kid >= 0 ? top.kidPad : b ? b[1] : t.slice(from, from + (w + top.ind) / 2);
          if (pad.length <= top.ind || pad.length >= w) return null;
          fix(...own(at, pad, s), `an opening ${s} left out put in`, line - 1);
          if (kid < 0) { top.kid = pad.length; top.kidPad = pad; }
          stack.push(top = { k: s, ind: pad.length, pad, line: line - 1, kid: w, kidPad: t.slice(from, i) });
          top.mine = kid >= 0 && s === '[';
        } else if (kid < 0) { top.kid = w; top.kidPad = t.slice(from, i); } else if (w !== kid) return null;
      } else if (prev === ':' && w > top.kid && c !== '{' && c !== '[') { // ("tags":⏎ its values below it, further in)
        const s = key ? '{' : '['; fix(end, 0, ' ' + s, `an opening ${s} left out put in`, line - 1);
        stack.push(top = { k: s, ind: top.kid, pad: top.kidPad, line: line - 1, kid: w, kidPad: t.slice(from, i) }); prev = s;
      }
    }
    if (c === '{' || c === '[') {
      if (prev === 'v') { const x = next(i + 1); if (x !== ',' && !(top.k === '{' && (x === '}' || x === ']'))) return null; fix(i, 1, '', `an opening ${c} too many taken out`); i++; continue; }
      const pad = /^[ \t]*/.exec(t.slice(from, i))[0]; stack.push({ k: c, ind: pad.length, pad, line, kid: -1, kidPad: '' }); prev = c; i++; end = i; first = false; continue;
    }
    if (!top) return null;
    if (c === ',') { prev = ','; i++; comma = i; } else if (c === ':') { prev = ':'; i++; end = i; } else {
      if (c !== '"') { WORD.lastIndex = i; const m = WORD.exec(t); if (!m) return null; e = i + m[0].length; }
      i = e; end = e; prev = 'v';
    }
    first = false;
  }
  if (stack.length || !put.length || put.length > 3) return null;
  // (a closer put in and one of its kind taken out: a line set too far out, not two brackets at fault -- it went to the object around)
  if (['}', ']'].some((c) => did.some((m) => m.startsWith(`a closing ${c} left out`)) && did.some((m) => m.startsWith(`a closing ${c} too many`)))) return null;
  let s = '', last = 0; for (const [a, d, x] of put) { if (a < last) return null; s += t.slice(last, a) + x; last = a + d; } s += t.slice(last);
  try { JSON.parse(s); } catch { return null; }
  return { text: s, cut: false, did, undone: false };
}
