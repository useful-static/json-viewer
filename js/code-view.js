// json.place code view: a virtualized, read-only source view. Only the lines
// in the viewport are rendered; each line is highlighted independently (a JSON
// string never spans a raw newline, so per-line highlighting is exact). The
// gutter marks lint errors; clicking a line reports its source offset.
import { tallScroll } from './tall-scroll.js';
import { hiddenRe } from './hidden.js';
import { modKey, keyLetter } from './keys.js';
import { NUM11, DIRECTIVE, TRUE11, FALSE11 } from './yaml-fast.js'; // (the reader's: a "%YAML 1.1" text's numbers -- 1_000, 0x1_F)

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 44 : 20;

// a line shows at most LINE_CAP chars, then how many more there are: a whole
// minified document is one line, and putting 50 MB of it in the page cost
// seconds of layout on every render (the rest is in the editor, or Format)
export const LINE_CAP = 10000;
// (highlighted: the first HL_CAP of them, the rest plain text -- a span a
// token over 10,000 chars of 1500-key rows was a second a frame)
const HL_CAP = 1500;
const SPAN_MAX = 300; // (one-digit numbers and their commas: 300 characters, some 2,100 px)

const TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b|([{}\[\],:]+)|(\/\/.*|\/\*.*?(?:\*\/|$))/g; // (6: a JSONC comment on its line -- its words were keys and numbers)
// (the colouring's end not inside a string: a string cut there went plain, the numbers in it coloured)
function capAt(line) { let q = -1; for (let i = 0; i < HL_CAP; i++) { const c = line.charCodeAt(i); if (q >= 0) { if (c === 92) i++; else if (c === 34) q = -1; } else if (c === 34) q = i; } return q >= 0 ? q : HL_CAP; } /* (a string from col 0 too) */
// (where a line's text ends before the comment that ends it -- "//", "/*", YAML's " #" -- none inside a string)
function valueEnd(line, yaml) {
  let q = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '\\' && !(yaml && q === "'")) i++; else if (c === q) q = ''; }
    else if ((c === '"' || c === "'") && (!yaml || !i || /[\s,[{:]/.test(line[i - 1]))) q = c; // (YAML: "it's" opens none)
    else if (yaml) { if (c === '#' && (!i || /\s/.test(line[i - 1]))) return i; }
    else if (c === '/' && line[i + 1] === '/') return i;
    else if (c === '/' && line[i + 1] === '*') { const e = line.indexOf('*/', i + 2); if (e < 0 || !line.slice(e + 2).trim()) return i; i = e + 1; }
  }
  return line.length;
}
// (past the colouring: plain, its strings each isolated where the line has right-to-left text -- an Hebrew key drawn after its value)
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
function plainTail(s) { if (!RTL.test(s)) return esc(s); let out = '', last = 0, left = 64; for (const m of s.matchAll(/"(?:[^"\\]|\\.)*"/g)) { if (!RTL.test(m[0])) continue; out += esc(s.slice(last, m.index)) + `<span>${esc(m[0])}</span>`; last = m.index + m[0].length; if (--left === 0) break; } return out + esc(s.slice(last)); } /* (only the strings with RTL text, the first 64: 778 a row drew a frame in 2.7 s) */

// (a direction control or an invisible character marked, as the tree and the
// editor mark them: "abc\u202Edef" drew as "abc"fed, a closed string and a
// word. Kept as the one character it is -- in a box of its own, so its
// direction stays in it -- the click's offset counts it as one)
// (not U+200C/U+200D, the joiners of an emoji family or a Persian word --
// the tree leaves them, and they were broken up here)
// (a box each for the first HID_MAX of a line; past them a "·" of the same
// length, offsets kept: 9,990 on a line were 9,990 boxes, 12 s to draw.
// A NUL as U+FFFD, one unit too: the HTML parser drops it, and a click
// past it landed one short)
const HID = hiddenRe(); // (hidden.js: the one list)
const HID_MAX = 64;
// (a line's budget, not a call's: highlight escapes token by token -- 564 boxes a row)
let hidLeft = HID_MAX;
function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(HID, (c) => (--hidLeft < 0 ? '\u00b7' : `<span class="code-hid" data-u="${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}">${c === '\0' ? '\ufffd' : c}</span>`));
}

// (Format's advice only where it moves what is cut off to lines of its own:
// not when the rest is one string -- 50 MB of one, or "x,y " over and over
// in one -- ending the line, its closers and comma aside. Where the cut
// falls: in a string or not, from the line's start to it; that string's end
// found by its quote)
// (the length of the line Format gives the string at from..e: two spaces a
// level open before it, its key's '"key": ' if it has one, and a comma)
function formattedLen(line, from, e) {
  let depth = 0, s = false;
  for (let i = 0; i < from; i++) { const c = line.charCodeAt(i); if (s) { if (c === 92) i++; else if (c === 34) s = false; } else if (c === 34) s = true; else if (c === 91 || c === 123) depth++; else if (c === 93 || c === 125) depth--; }
  let key = 0, k = from - 1;
  while (k >= 0 && /\s/.test(line[k])) k--;
  if (line[k] === ':') {
    k--; while (k >= 0 && /\s/.test(line[k])) k--;
    if (line.charCodeAt(k) === 34) { let j = k - 1; for (; j >= 0; j--) { if (line.charCodeAt(j) !== 34) continue; let b = 0, q = j - 1; while (q >= 0 && line.charCodeAt(q) === 92) { b++; q--; } if (b % 2 === 0) break; } if (j >= 0) { key = k - j + 1 + 2; try { key = JSON.stringify(JSON.parse(line.slice(j, k + 1))).length + 2; } catch { /* as written */ } } } // (as Format writes it: 300 \u00e9 escapes are 300 characters there)
  }
  const lead = /^\s*/.exec(line)[0].length; // (the levels open on lines before: this line's indent)
  return lead + 2 * Math.max(0, depth) + key + (e - from + 1) + 1;
}
function splitHelps(line) {
  let s = false, from = -1; // (from: where the string open at the cut began)
  for (let i = 0; i < LINE_CAP; i++) { const c = line.charCodeAt(i); if (s) { if (c === 92) i++; else if (c === 34) s = false; } else if (c === 34) { s = true; from = i; } }
  let e = LINE_CAP;
  // (out of a string at the cut: the same if one only starts there -- after
  // spaces, a ":" or a ",", or a key and its ":" ({"k": and 9,996 spaces, then
  // 300,000 x's; "key":"x..." at the cut) were told Format splits it)
  for (let hop = 0; hop < 3; hop++) {
    // (and a few short values before it: "1," then the key -- after Format still one long line)
    if (!s) { const e0 = e; while (e < line.length && e - e0 < 1000 && /[\s,:\w.+-]/.test(line[e])) e++; if (line.charCodeAt(e) !== 34) return true; from = e; e++; }
    for (;;) {
      e = line.indexOf('"', e); if (e < 0) return false; // (never closed: one broken string)
      let k = e - 1, bs = 0; while (k >= 0 && line.charCodeAt(k) === 92) { bs++; k--; }
      if (bs % 2 === 0) break;
      e++;
    }
    let a = e + 1; while (a < line.length && /\s/.test(line[a])) a++;
    if (line[a] === ':') { s = false; e = a; continue; } // (a key: its value next)
    const rest = line.slice(e + 1);
    // (a string short enough for a line of its own: Format moves it there, and the rest with it)
    // (its line after Format: the indent of its depth, its key, the string and a
    // comma -- 100 allowed for all but the string, a 200-character key or 60
    // levels went past the cap and were still told so)
    return formattedLen(line, from, e) < LINE_CAP || rest.length > 1000 || !/^[\s,\]}]*$/.test(rest);
  }
  return true;
}
let codeViews = 0; // (row ids unique across views)
export function highlightLine(line, top = true) {
  if (top) hidLeft = HID_MAX;
  // A pathological single line (a whole compact document on one line) must not
  // run the token regex over megabytes: highlight a prefix, escape the rest.
  if (line.length > 20000) return highlightLine(line.slice(0, 20000), false) + esc(line.slice(20000));
  let out = '', last = 0, m, n = 0;
  TOKEN.lastIndex = 0;
  // (SPAN_MAX boxes a line, the rest plain: {"k":[{"k":[ 800 deep was 750 a line, 34,000 in the pane, each screen of a scroll 0.9 s)
  while ((m = TOKEN.exec(line))) {
    if (++n > SPAN_MAX) return out + plainTail(line.slice(last));
    out += esc(line.slice(last, m.index));
    if (m[1] !== undefined) out += `<span class="${m[2] ? 'tk-key' : 'tk-str'}">${esc(m[1])}</span>` + (m[2] ? esc(m[2]) : '');
    else if (m[3] !== undefined) out += `<span class="tk-num">${esc(m[3])}</span>`;
    else if (m[4] !== undefined) out += `<span class="tk-lit">${esc(m[4])}</span>`;
    else if (m[5] !== undefined) out += `<span class="tk-punc">${esc(m[5])}</span>`;
    else if (m[6] !== undefined) out += `<span class="tk-com">${esc(m[6])}</span>`;
    last = m.index + m[0].length;
  }
  out += esc(line.slice(last));
  return out;
}

// A YAML line, highlighted on its own (a block scalar's or a multi-line
// quoted string's later lines read as plain text): keys, quoted and plain
// scalars (a number, true/false/null/~ by their YAML 1.2 core spellings),
// comments, anchors/aliases/tags and indicators. Flow collections ({ } [ ])
// split plain scalars at commas.
// a plain YAML scalar's token class (the editor's YAML highlighting uses it too)
// (a "%YAML 1.1" directive at the text's start -- past a BOM and comment lines, tab-indented too: the library reads it there)
export const yamlIs11 = (text) => (DIRECTIVE.exec(text.slice(0, 4096).replace(/\r\n?/g, '\n').replace(/^\ufeff?(?:[ \t]*(?:#[^\n]*)?\n)*/, '')) || [])[2] === '1';
let yaml11 = false; // (the view drawing now: its text's "%YAML 1.1")
// (1.1: its yes/no/on/off words and "." as the reader reads them -- literals; a date a string, not a number)
export const yamlScalarClass = (word, v11 = false) => (v11 && (TRUE11.has(word) || FALSE11.has(word) || word === '.') ? 'tk-lit' : (v11 ? NUM11.test(word) && !/^\d{4}-/.test(word) : YNUM.test(word)) ? 'tk-num' : YLIT.test(word) ? 'tk-lit' : 'tk-str');
// (the reader's own numbers, yaml-fast.js CORE_NUM: 012 a number, 1_000 and 0x1_F strings -- coloured the other way round)
const YNUM = /^(?:[-+]?[0-9]+|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const YLIT = /^(?:true|True|TRUE|false|False|FALSE|null|Null|NULL|~)$/;
// (a YAML row past its coloured characters: plain, its right-to-left words in a box each as past the 300 boxes -- they have
// no quotes for plainTail to find; read from the brackets open where the coloured part, drawn just before, ended)
// (and from what it ended in -- a comment '#', a quoted text its quote, a plain one 'p', 'P' after a space: its rest is one
// text; read afresh, a comment's ": " and quotes parted it, its right-to-left words in another order than before 1,500)
let flowOpen = 0, textOpen = '';
export const yamlTail = (s) => (RTL.test(s) ? highlightYamlLine(s, false, true) : esc(s));
export function highlightYamlLine(line, top = true, tail = false) {
  if (top) hidLeft = HID_MAX;
  if (line.length > 20000) return highlightYamlLine(line.slice(0, 20000), false, tail) + esc(line.slice(20000));
  // (as highlightLine's: a flow list on one line; past them a word with right-to-left text still in a box, the first 64, as plainTail's: {…, שלום: 1, עולם: 2} drew its keys from the last to the first)
  let boxes = tail ? SPAN_MAX : 0, rtlLeft = 64; const span = (cls, s) => (++boxes <= SPAN_MAX ? `<span class="${cls}">${esc(s)}</span>` : RTL.test(s) && --rtlLeft >= 0 ? `<span>${esc(s)}</span>` : esc(s));
  const n = line.length;
  const sep = (k) => k >= n || line[k] === ' ' || line[k] === '\t';
  let out = '', i = 0, flow = tail ? flowOpen : 0;
  // a scalar followed by ": " (or ":" at the end, or in a flow ":," etc.) is a key
  const keyAfter = (k) => { let j = k; while (j < n && (line[j] === ' ' || line[j] === '\t')) j++; return line[j] === ':' && (sep(j + 1) || (flow && ',]}'.includes(line[j + 1]))); };
  let on = tail ? textOpen : '', end = ''; if (on === 'P' && line[0] === '#') on = '#';
  if (!tail && /^(---|\.\.\.)(\s|$)/.test(line)) { out += span('tk-punc', line.slice(0, 3)); i = 3; }
  while (i < n) {
    const ch = on || line[i], j0 = on ? i : i + 1; on = ''; // (on: inside a text already, its first character none)
    if (ch === ' ' || ch === '\t') { let j = i; while (j < n && (line[j] === ' ' || line[j] === '\t')) j++; out += line.slice(i, j); i = j; continue; }
    if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) { out += span('tk-com', line.slice(i)); end = '#'; break; }
    if (ch === '"' || ch === "'") {
      let j = j0; end = ch;
      while (j < n) {
        if (ch === '"' && line[j] === '\\') { j += 2; continue; }
        if (line[j] === ch) { if (ch === "'" && line[j + 1] === "'") { j += 2; continue; } j++; end = ''; break; }
        j++;
      }
      out += span(keyAfter(j) ? 'tk-key' : 'tk-str', line.slice(i, j)); i = j; continue;
    }
    if ('{['.includes(ch)) { flow++; out += span('tk-punc', ch); i++; continue; }
    if ('}]'.includes(ch)) { flow = Math.max(0, flow - 1); out += span('tk-punc', ch); i++; continue; }
    if (ch === ',' && flow) { out += span('tk-punc', ch); i++; continue; }
    if ((ch === '-' || ch === '?' || ch === ':') && sep(i + 1)) { out += span('tk-punc', ch); i++; continue; }
    if (ch === ':' && flow && ',]}'.includes(line[i + 1])) { out += span('tk-punc', ch); i++; continue; }
    if ((ch === '|' || ch === '>') && /^[|>][-+0-9]*(\s|$)/.test(line.slice(i))) { const m = /^[|>][-+0-9]*/.exec(line.slice(i))[0]; out += span('tk-punc', m); i += m.length; continue; }
    if (ch === '&' || ch === '*' || ch === '!') { let j = i + 1; while (j < n && !' \t,[]{}'.includes(line[j])) j++; out += span('tk-punc', line.slice(i, j)); i = j; continue; }
    // a plain scalar: to ": ", " #", or (in a flow) , ] }
    let j = i;
    while (j < n) {
      const c = line[j];
      if (c === ':' && (sep(j + 1) || (flow && ',]}'.includes(line[j + 1])))) break;
      if (c === '#' && (line[j - 1] === ' ' || line[j - 1] === '\t')) break;
      if (flow && ',]}'.includes(c)) break;
      j++;
    }
    let e = j; while (e > i && (line[e - 1] === ' ' || line[e - 1] === '\t')) e--;
    const word = line.slice(i, e);
    const cls = keyAfter(e) ? 'tk-key' : yamlScalarClass(word, yaml11);
    out += span(cls, word) + line.slice(e, j); i = j; if (j === n) end = e < j ? 'P' : 'p';
  }
  flowOpen = flow; textOpen = end;
  return out;
}

// where each line starts (as text.split('\n') would cut it -- and at a lone
// '\r', an old Mac file's line break, which showed the whole file as one
// line): a count pass, then a fill pass, so the array is allocated once
export function lineStartsOf(text) {
  if (text.indexOf('\r') >= 0) {
    // (indexOf for each, not a regex: faster, and no growing array)
    const scan = (put) => {
      let k = 1, n = text.indexOf('\n'), r = text.indexOf('\r');
      while (n >= 0 || r >= 0) {
        let p;
        if (r >= 0 && (n < 0 || r < n)) { p = r; if (text.charCodeAt(r + 1) === 10) { p = r + 1; n = text.indexOf('\n', p + 1); } r = text.indexOf('\r', r + 1); }
        else { p = n; n = text.indexOf('\n', n + 1); }
        if (put) put[k] = p + 1;
        k++;
      }
      return k;
    };
    const starts = new Int32Array(scan(null));
    scan(starts);
    return starts;
  }
  let n = 1;
  for (let p = text.indexOf('\n'); p >= 0; p = text.indexOf('\n', p + 1)) n++;
  const starts = new Int32Array(n);
  let i = 1;
  for (let p = text.indexOf('\n'); p >= 0; p = text.indexOf('\n', p + 1)) starts[i++] = p + 1;
  return starts;
}

export function createCode(container, opts = {}) {
  // (a tap or Enter here: the place in the text kept while its node is selected, its first line in view -- the line
  // tapped, scrolled sideways, went back to its start under the finger, and up or down to a third of the view)
  let tapped = null;
  const onOffset = async (off) => {
    const at = tapped = { top: viewTop(), left: container.scrollLeft };
    try { if (opts.onOffset) await opts.onOffset(off); } finally { if (tapped === at) tapped = null; }
  };
  const inPlace = (li) => { const y = li * ROW_H, top = viewTop(); return !!tapped && tapped.top === top && tapped.left === container.scrollLeft && y >= top && y + ROW_H <= top + container.clientHeight; };
  let highlight = opts.language === 'yaml' ? highlightYamlLine : highlightLine, isY11 = false;
  // the text and where each line starts: a visible line is sliced out when it
  // is drawn (one string per line of a formatted 50 MB text held ~170 MB)
  let src = '';
  let lineStarts = new Int32Array(0);
  let lineCount = 0;
  // (a CRLF line's \r left off: written into the row, the page made it a
  // second line break)
  const lineAt = (i) => { let e = i + 1 < lineCount ? lineStarts[i + 1] - 1 : src.length; if (e > lineStarts[i] && src.charCodeAt(e - 1) === 13) e--; return src.slice(lineStarts[i], e); };
  let errorLines = new Map(); // line index (0-based) -> [messages]
  // (rows built, by line, kept from frame to frame: each frame rebuilt every
  // visible row, a span a token -- a second a frame on lines of 1500 keys)
  let rows = new Map();
  let selRange = null; // {startLine, endLine}

  const spacer = document.createElement('div');
  spacer.className = 'code-spacer';
  const layer = document.createElement('div');
  layer.className = 'code-layer';
  container.append(spacer, layer);
  container.setAttribute('role', 'listbox'); // (listbox / option: a list has no active descendant, and its items were unnamed to a reader)
  container.setAttribute('aria-label', (opts.language === 'yaml' ? 'YAML' : 'JSON') + ' source, read-only');
  container.tabIndex = 0;
  const idBase = 'cl' + (++codeViews) + '-';
  // (the container outlives the view -- #code, reused by the next one: its
  // listeners go with destroy(), or each old view, its text and its scroll
  // redraw stayed, one per New or Done)
  const ac = new AbortController(), live = { signal: ac.signal };
  container.addEventListener('scroll', () => requestAnimationFrame(render), live);
  // (a taller pane, unscrolled -- the window made larger: its new space drawn; 404 px stayed blank)
  const resized = typeof ResizeObserver === 'function' ? new ResizeObserver(() => requestAnimationFrame(render)) : null;
  if (resized) { resized.observe(container, { box: 'border-box' }); /* (its border box: a scrollbar shown or hidden by the rows drawn changed the content box -- 42 redraws in 700 ms, idle) */ ac.signal.addEventListener('abort', () => resized.disconnect()); }
  // (more lines than a browser lets an element be tall: tall-scroll.js)
  const tall = tallScroll(container, spacer, undefined, ac.signal);
  const sizeSpacer = () => tall.size(lineCount * ROW_H);
  const viewTop = tall.top, scrollToY = tall.scrollTo;
  let cursorLine = 0;
  // Copy: the text the selection spans, from the source -- its rows past the
  // screen are not in the page (only what was drawn was copied), a box's
  // label not the character, a cut line's tail missing. Ctrl+A: all of it
  // (it selected the page's buttons and the rows on screen).
  let selectAll = false;
  // (the selection's start kept by its place in the text: Shift+click after a scroll -- its row out of view, hidden --
  // and the browser took the first row drawn as the start: 401 characters copied of 12,243)
  // (extendFrom: while the browser's anchor stays where that Shift+click left it -- another selection, a drag
  // elsewhere, a new text: not -- Format, a set selection, a tree drag copied a start not shown)
  let anchorOff = null, extendFrom = null, extAt = null;
  // (dragging: a press held. The wheel turned meanwhile takes its row out of view, and the browser moves the start to a
  // row drawn: 518 characters copied of 6,188 -- the place pressed kept, whatever the start then is)
  let dragging = null, before = null; // (before: the selection a press found, and where it was from)
  // (let go of past the pane -- over the status bar, the tree, the header, as a drag that scrolls ends: the selection's end is
  // in no line, and the browser's own copy took the rows drawn, not from the line pressed, with the status bar's or the menus'
  // words, unsaid. Taken to the last line in view, or from the first; outAt: where that was, while the selection is still that)
  let outAt = null;
  // (past the window's left edge the end is the pane's own start, in no line either)
  const paneTop = (n, o) => o === 0 && (n === container || n === spacer || n === layer), inLines = (n, o) => container.contains(n) && !paneTop(n, o);
  const paneEnd = (node, off) => {
    const r = document.createRange(); r.selectNode(container); const y = viewTop();
    if (paneTop(node, off) || r.comparePoint(node, off) < 0) return lineStarts[Math.min(lineCount - 1, Math.floor(y / ROW_H))];
    const i = Math.max(0, Math.min(lineCount, Math.floor((y + container.clientHeight) / ROW_H)) - 1);
    return lineStarts[i] + lineAt(i).length;
  };
  const focusAt = (sel) => {
    const n = sel.focusNode, o = sel.focusOffset;
    if (!n || inLines(n, o) || extendFrom == null) return offsetAt(n, o);
    return dragging ? paneEnd(n, o) : outAt && outAt.node === n && outAt.at === o ? outAt.off : null;
  };
  document.addEventListener('selectionchange', () => {
    const sel = document.getSelection();
    if (dragging && sel && sel.rangeCount) {
      const n = sel.anchorNode, r = n && n !== layer && layer.contains(n) ? (n.nodeType === 1 ? n : n.parentElement).closest('.code-row') : null;
      const off = r && r.style.visibility !== 'hidden' ? offsetAt(n, sel.anchorOffset) : null;
      // (in the row pressed still: a double click's word, dragged back, starts at its end)
      // (a triple click's line, dragged up: from its end, the start of the row after)
      if (off != null && (dragging.row === undefined || dragging.row === r.id)) { dragging.row = r.id; extendFrom = off; }
      else if (off != null && dragging.clicks > 2 && off === lineStarts[Number(dragging.row.slice(idBase.length)) + 1]) extendFrom = off;
      if (extendFrom != null) { anchorOff = extendFrom; extAt = [n, sel.anchorOffset]; return; }
    }
    if (extendFrom != null) {
      if (!extAt && sel) { extAt = [sel.anchorNode, sel.anchorOffset]; return; }
      if (sel && extAt && sel.anchorNode === extAt[0] && sel.anchorOffset === extAt[1]) return;
      extendFrom = null; extAt = null;
    }
    if (!sel || !sel.rangeCount || !layer.contains(sel.anchorNode)) { anchorOff = null; return; }
    if (sel.anchorNode === layer) { anchorOff = sel.anchorOffset === 0 && selectAll ? 0 : null; return; } // (Ctrl+A: from the text's start -- Shift+click after it copied from the click before it)
    const el = sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement, row = el && el.closest && el.closest('.code-row');
    if (row && row.style.visibility !== 'hidden') anchorOff = offsetAt(sel.anchorNode, sel.anchorOffset);
  }, live);
  // (the right button, or a Mac's Ctrl+click, opens the menu and leaves the selection: its Copy, after Ctrl+A, took the
  // rows drawn -- 1,165 characters of 177,782, unsaid)
  const plainPress = (e) => e.button === 0 && !(e.ctrlKey && (e.pointerType ?? 'mouse') === 'mouse');
  // (WebKit: marked text dragged, no pointerup nor pointercancel comes for it, and the next press has a mousedown alone -- let go
  // of past the pane, the rows drawn were copied and the tree's words, not from the line pressed: told, its pointerdown came)
  let told = false;
  const press = (e) => {
    if (!plainPress(e)) return;
    { const s = document.getSelection(); before = !e.shiftKey && extendFrom != null && s && s.rangeCount && !s.isCollapsed ? { at: [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset], extendFrom, extAt } : null; }
    extendFrom = e.shiftKey && anchorOff != null ? anchorOff : null; extAt = null;
    dragging = !e.shiftKey && e.pointerType !== 'touch' && e.target !== container ? {} : null;
  };
  container.addEventListener('pointerdown', (e) => { told = true; press(e); }, { capture: true, signal: ac.signal });
  container.addEventListener('mousedown', (e) => { if (!told) press(e); told = false; if (dragging) dragging.clicks = e.detail; }, { capture: true, signal: ac.signal });
  // (its last selectionchange comes after it)
  for (const type of ['pointerup', 'pointercancel', 'dragend']) window.addEventListener(type, () => { const d = dragging; if (d) setTimeout(() => { if (dragging !== d) return; const s = document.getSelection(), n = s && s.focusNode; outAt = n && extendFrom != null && !inLines(n, s.focusOffset) ? { node: n, at: s.focusOffset, off: paneEnd(n, s.focusOffset) } : null; dragging = null; }, 60); }, { capture: true, signal: ac.signal });
  const offsetAt = (node, off) => {
    const el = node && (node.nodeType === 1 ? node : node.parentElement);
    const row = el && el.closest && el.closest('.code-row');
    if (!row || row.parentNode !== layer || !row.id.startsWith(idBase)) return null;
    const i = Number(row.id.slice(idBase.length)), text = row.querySelector('.code-text');
    let col = 0;
    const len = (i + 1 < lineCount ? lineStarts[i + 1] : src.length) - lineStarts[i];
    // (in the text: to there; in the "… more characters" tail: the whole line;
    // on the row itself, before its text -- a drag ending in the gutter -- its
    // start: taken as its end, a line not shown selected was copied)
    if (text && text.contains(node)) { const r = document.createRange(); r.setStart(text, 0); try { r.setEnd(node, off); col = r.toString().length; } catch { col = 0; } return lineStarts[i] + (col >= LINE_CAP ? lineAt(i).length : Math.min(col, lineAt(i).length)); /* (in the text, never past its break: an empty line's &nbsp; took its \n, a CRLF's \r alone) */ /* (past the cap -- the tail is in the text: the line, not its break) */ }
    const more = row.querySelector('.code-more');
    if (more && more.contains(node)) return lineStarts[i] + lineAt(i).length; // (the line, not its break: a drag into the tail copied the \n too)
    if (node === row) { const kid = row.childNodes[off]; return lineStarts[i] + (kid && (kid === text || kid.classList && kid.classList.contains('code-gutter')) ? 0 : len); }
    if (row.querySelector('.code-gutter').contains(node)) return lineStarts[i];
    return lineStarts[i] + len;
  };
  document.addEventListener('copy', (e) => { // (on the document: a selection that ends past the pane is copied from what holds both)
    if (e.defaultPrevented || !(container.contains(e.target) || (extendFrom != null && (outAt || dragging) && !(e.target.closest && e.target.closest('input, textarea, [contenteditable]'))))) return; // (taken already: the table's cell, its grid focused; a box's own text: Firefox keeps the page's selection beside it)
    const sel = document.getSelection();
    let text = null;
    // (all, while the selection is still Ctrl+A's -- the layer's whole contents --
    // focus gone and back or not; another selection is its own)
    const r0 = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (selectAll && r0 && r0.startContainer === layer && r0.endContainer === layer) text = src;
    else if (selectAll) selectAll = false;
    if (text == null && sel && sel.rangeCount && !sel.isCollapsed) {
      // (extendFrom whatever the anchor is in: its row hidden, out of view, the browser moved it out of the lines -- extended
      // upward, only the rows on screen were copied; the focus is in them, or b is null)
      const a = extendFrom ?? offsetAt(sel.anchorNode, sel.anchorOffset), b = focusAt(sel);
      if (a != null && b != null) text = src.slice(Math.min(a, b), Math.max(a, b));
    }
    if (text == null || !e.clipboardData) return;
    e.clipboardData.setData('text/plain', text); e.preventDefault();
  }, live);
  // (dragged out: the text a copy takes -- all of it after Ctrl+A was the rows on screen, 10,847 of 153,892
  // characters, unsaid. The press that begins the drag had let "all" go; the selection is still there)
  container.addEventListener('dragstart', (e) => {
    const sel = document.getSelection(), r0 = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
    if (!r0 || sel.isCollapsed || !e.dataTransfer) return;
    // (the marked text itself is dragged, what is marked stays: so do the places it was marked from and to -- let go outside the
    // pane before, the rows drawn went with it, and into the next copy, the tree's words among them)
    if (before && [sel.anchorNode, sel.anchorOffset, sel.focusNode, sel.focusOffset].every((x, i) => x === before.at[i])) { ({ extendFrom, extAt } = before); dragging = null; }
    let text = null;
    if (r0.startContainer === layer && r0.endContainer === layer) { if (!wasAll) return; selectAll = true; text = src; }
    else { const a = extendFrom ?? offsetAt(sel.anchorNode, sel.anchorOffset), b = focusAt(sel); if (a != null && b != null) text = src.slice(Math.min(a, b), Math.max(a, b)); }
    if (text != null) { e.dataTransfer.clearData(); e.dataTransfer.setData('text/plain', text); }
  }, live);
  let wasAll = false;
  container.addEventListener('pointerdown', () => { wasAll = selectAll; }, { capture: true, signal: ac.signal });
  container.addEventListener('pointerdown', (e) => { if (e.target !== container && plainPress(e)) selectAll = false; }, live); // (on the scrollbar -- the container itself: the selection stays, so does "all"; Ctrl+C copied the rows on screen)
  container.addEventListener('keydown', (e) => {
    if (modKey(e) && keyLetter(e) === 'a') { // (keys.js: Ctrl+A on a Russian layout, key "ф")
      e.preventDefault(); selectAll = true;
      const r = document.createRange(); r.selectNodeContents(layer); const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      return;
    }
    if (!(e.ctrlKey || e.metaKey) && !['Shift', 'Control', 'Meta', 'Alt', 'Tab'].includes(e.key) && selectAll) {
      selectAll = false; // (Tab away and back: still all)
      // (its highlight with it: every row drawn stayed marked, Ctrl+C then copied the rows on screen)
      const sel = document.getSelection(), r = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      if (r && r.startContainer === layer && r.endContainer === layer) sel.removeAllRanges();
    }
  }, live);
  container.addEventListener('keydown', (e) => {
    // (Home, End and the page keys move the cursor line too, as in the tree:
    // End scrolled the page alone, the next ArrowDown jumped back to line 2)
    const page = Math.max(1, Math.floor(container.clientHeight / ROW_H) - 1);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }[e.key];
    if (step !== undefined && !e.altKey && !e.metaKey) {
      e.preventDefault();
      cursorLine = Math.min(lineCount - 1, Math.max(0, step === Infinity ? lineCount - 1 : step === -Infinity ? 0 : cursorLine + step));
      selRange = { startLine: cursorLine, endLine: cursorLine };
      const y = cursorLine * ROW_H, top = viewTop();
      if (y < top) scrollToY(y);
      else if (y + ROW_H > top + container.clientHeight) scrollToY(y + ROW_H - container.clientHeight);
      render();
    } else if (e.key === 'Enter' && lineCount) {
      e.preventDefault();
      // (the line's first character past its indent: its start is in the
      // indent, which is the enclosing container's)
      let o = lineStarts[cursorLine] || 0;
      const e2 = cursorLine + 1 < lineCount ? lineStarts[cursorLine + 1] : src.length;
      while (o < e2 && (src.charCodeAt(o) === 32 || src.charCodeAt(o) === 9)) o++;
      onOffset(o < e2 ? o : lineStarts[cursorLine] || 0);
    }
  }, live);

  // (keep: the same text, its problems new -- an edit's reply after Done:
  // the scroll and the selection stay)
  function setSource(text, errors, { keep = false } = {}) {
    if (!keep) selectAll = false; // (Ctrl+A was the text before: a Copy took the new one whole)
    isY11 = yamlIs11(text);
    if (!keep || text !== src) { anchorOff = null; extendFrom = null; extAt = null; } // (offsets into the text before)
    const same = keep && text === src;
    src = text;
    if (!same) { lineStarts = lineStartsOf(text); lineCount = lineStarts.length; }
    errorLines = new Map(); rows = new Map();
    for (const e of errors || []) {
      // (by its offset: the parser's line numbers count '\n' only)
      const { line, col } = e.offset != null ? lineColAt(e.offset) : { line: e.line, col: e.col };
      const li = line - 1;
      if (!errorLines.has(li)) errorLines.set(li, []);
      errorLines.get(li).push(`${e.severity === 'warning' ? 'warning' : 'error'}: ${e.said || e.message} (col ${col})`);
    }
    if (same) { render(); return; }
    selRange = null;
    tall.reset(); container.scrollLeft = 0; // (its left edge too: a new text opened 900 px along)
    sizeSpacer();
    render();
  }

  // (sideways too, to the offset's column: on a minified line the line was
  // marked, the value 20,000 px along it off-screen. Where the column is drawn,
  // read from the row -- by one char's width, tabs, CJK and a fallback font
  // put it a screen away; past LINE_CAP, not drawn: the line's start)
  function scrollToCol(li, offset) {
    const col = offset - lineStarts[li], row = rows.get(li);
    if (!row || col < 0) return;
    if (col >= LINE_CAP) { container.scrollLeft = 0; return; }
    const text = row.querySelector('.code-text'), gut = row.querySelector('.code-gutter'), gw = gut ? gut.offsetWidth : 0;
    if (!text) return;
    const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
    let n, k = col, x = null;
    while ((n = walk.nextNode())) {
      if (k <= n.length) { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k); x = r.getBoundingClientRect().left - container.getBoundingClientRect().left + container.scrollLeft; break; }
      k -= n.length;
    }
    if (x == null) return;
    const left = container.scrollLeft, w = container.clientWidth;
    if (x < left + gw || x + 8 > left + w) container.scrollLeft = Math.max(0, x - gw - (w - gw) / 3);
  }
  let _cw = 0;
  function charWidth() {
    if (_cw) return _cw;
    const probe = document.createElement('span');
    probe.className = 'code-text';
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    probe.textContent = '0'.repeat(100);
    container.append(probe);
    _cw = probe.getBoundingClientRect().width / 100 || 8;
    probe.remove();
    return _cw;
  }

  function render() {
    yaml11 = isY11;
    sizeSpacer(); // (the view's height and the zoom are in it)
    const top = viewTop(), shift = container.scrollTop - top;
    const h = container.clientHeight;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(lineCount, Math.ceil((top + h) / ROW_H) + 4);
    const kept = new Map();
    // (the cursor's line scrolled out: no active descendant -- it named a row
    // that was gone)
    if (cursorLine < first || cursorLine >= last) container.removeAttribute('aria-activedescendant');
    for (let i = first; i < last; i++) {
      const old = rows.get(i);
      if (old) {
        old.classList.toggle('selected', !!(selRange && i >= selRange.startLine && i <= selRange.endLine));
        old.style.top = i * ROW_H + shift + 'px'; old.style.visibility = '';
        if (i === cursorLine) { old.setAttribute('aria-current', 'true'); old.setAttribute('aria-selected', 'true'); container.setAttribute('aria-activedescendant', old.id); } else { old.removeAttribute('aria-current'); old.setAttribute('aria-selected', 'false'); }
        kept.set(i, old);
        continue;
      }
      const line = lineAt(i);
      const el = document.createElement('div');
      el.className = 'code-row';
      if (errorLines.has(i)) el.classList.add('has-error');
      if (selRange && i >= selRange.startLine && i <= selRange.endLine) el.classList.add('selected');
      el.style.top = i * ROW_H + shift + 'px';
      el.style.height = ROW_H + 'px';
      el.setAttribute('role', 'option');
      el.id = idBase + i; // (the focus is the list's: aria-activedescendant names the cursor's line)
      // (no name of its own: "line N" hid the line's text; its gutter says the number)
      el.setAttribute('aria-selected', String(i === cursorLine));
      el.setAttribute('aria-setsize', String(lineCount)); el.setAttribute('aria-posinset', String(i + 1)); // (41 rows in the page of 400,002: "of 41" without these)
      const probs0 = errorLines.has(i) ? errorLines.get(i) : null, probs = probs0 && (probs0.length > 20 ? [...probs0.filter((p) => /^error/.test(p)), ...probs0.filter((p) => !/^error/.test(p))] : probs0), shown = probs && (probs.length > 20 ? /* (errors first: 24 warnings named, the 2 errors in "and 6 more") */ [...probs.slice(0, 20), `and ${(probs.length - 20).toLocaleString('en-US')} more`] : probs); // (10,000 on one line: a 76,785-character description)
      if (probs) el.setAttribute('aria-description', 'problem: ' + shown.join('; ')); // (the gutter's title alone: no reader nor key reached it)
      if (i === cursorLine) { el.setAttribute('aria-current', 'true'); container.setAttribute('aria-activedescendant', el.id); }
      const gut = document.createElement('span');
      gut.className = 'code-gutter';
      gut.textContent = i + 1;
      if (probs) { gut.title = shown.join('\n'); gut.classList.add('err'); }
      const code = document.createElement('span');
      code.className = 'code-text';
      const cut = line.length > HL_CAP ? capAt(line) : line.length;
      code.innerHTML = highlight(line.slice(0, cut)) || '&nbsp;';
      if (line.length > HL_CAP) code.insertAdjacentHTML('beforeend', (highlight === highlightYamlLine ? yamlTail : plainTail)(line.slice(cut, LINE_CAP))); // (escaped and marked too: an RLO past the colouring turned the rest of the row around)
      el.append(gut, code);
      if (line.length > LINE_CAP) {
        const more = document.createElement('span');
        more.className = 'code-more';
        // (Format's advice where the rest holds more than one value: one long string -- 50 MB of it -- Format does not split; a MB looked at)
        more.textContent = ` … +${(line.length - LINE_CAP).toLocaleString('en-US')} more characters` + (splitHelps(line) ? (opts.splitAdvice ? opts.splitAdvice() : ' (Format splits it into lines)') : '');
        code.append(more);
      }
      el.addEventListener('click', (ev) => {
        // (on the "… more characters" tail: past the cap, said -- the offset held at the cap, a comma, selected $)
        if (ev.target.closest && ev.target.closest('.code-more') && opts.onPastCap) { cursorLine = i; render(); opts.onPastCap(lineStarts[i] + LINE_CAP); return; } // (the row marked as the keys' line; LINE_CAP: column 10,001, the first not shown)
        let idx = caretIndex(code, ev.clientX, ev.clientY);
        if (idx < 0) { const rect = code.getBoundingClientRect(); idx = Math.floor((ev.clientX - rect.left) / charWidth()); } // (no caret API: by one char's width)
        idx = Math.max(0, Math.min(line.length, LINE_CAP, idx));
        // (right of the text: the line's own value -- past its comma was the object around it, and Copy value then took all of
        // that, the whole document from a top line)
        // (a comment after it too: "a": 1, // note -- it was the whole document still)
        // (and one before its comma: "a": 1 /* note */, -- the last such taken off, then the comma before it)
        if (idx === line.length) { const yaml = highlight === highlightYamlLine, cut = (s) => s.replace(/,?\s*$/, ''); let v = cut(line.slice(0, valueEnd(line, yaml))), k;
          while (!yaml && v.endsWith('*/') && (k = v.lastIndexOf('/*')) >= 0) v = cut(v.slice(0, k)); idx = v.length || line.length; }
        cursorLine = i; // (the keyboard goes on from the line clicked)
        // (clicked inside what was marked, the browser leaves no caret: Shift+click after it marked and copied nothing)
        // (it takes the mark away after this event: looked at then)
        if (!ev.shiftKey) { const at = caretAt(code, ev.clientX, ev.clientY); if (at) setTimeout(() => { const sel = document.getSelection(); if (sel && !sel.rangeCount && layer.contains(at[0]) && at[1] <= at[0].length) sel.collapse(at[0], at[1]); }, 0); }
        onOffset(lineStarts[i] + idx);
      });
      kept.set(i, el);
    }
    // (rows kept stay in place, the gone ones taken out, new ones put in line
    // order: all taken out and put back each frame, a selection of lines was
    // gone at the first scroll)
    // (the rows holding the page selection's ends kept, scrolled out or not:
    // taken out, a selection of lines shrank to what was on screen)
    { const sel = document.getSelection(), lineOf = new Map([...rows].map(([i, el]) => [el, i]));
      for (const nd of sel && sel.rangeCount ? [sel.anchorNode, sel.focusNode] : []) {
        const r = nd && (nd.nodeType === 1 ? nd : nd.parentElement); const row = r && r.closest && r.closest('.code-row');
        // (out of view: hidden, off the page -- in the tall view its top went stale, drawn over other lines)
        if (row && row.parentNode === layer && lineOf.has(row) && !kept.has(lineOf.get(row))) { kept.set(lineOf.get(row), row); row.style.visibility = 'hidden'; row.style.top = '-1000px'; }
      }
      const sorted = [...kept].sort((x, y) => x[0] - y[0]); kept.clear(); for (const [i, el] of sorted) kept.set(i, el); }
    { const keep = new Set(kept.values()); for (const el of [...layer.children]) if (!keep.has(el)) el.remove(); } // (any not kept: a new text's view reset the map, its rows stayed)
    let at = layer.firstChild;
    for (const el of kept.values()) { if (el === at) at = at.nextSibling; else layer.insertBefore(el, at); }
    rows = kept;
    // (by its parts, not the row: the row is as wide as this made it)
    // (every row as wide as the widest drawn: a short row's sticky gutter went
    // with it, out of view, on a sideways scroll)
    { let w = 0; for (const el of kept.values()) if (el.style.visibility !== 'hidden') { let rw = 0; for (const c of el.children) rw += c.offsetWidth; w = Math.max(w, rw); } layer.style.setProperty('--row-w', w + 'px'); }
  }

  // an offset's 1-based line and column (UTF-16 units, as the parser's)
  function lineColAt(offset) { const li = lineOfOffset(offset); return { line: li + 1, col: offset - lineStarts[li] + 1 }; }
  function lineOfOffset(offset) {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1; }
    return lo;
  }

  return {
    destroy() {
      ac.abort(); src = ''; lineStarts = new Int32Array(0); lineCount = 0; errorLines = new Map(); rows = new Map(); layer.replaceChildren();
      // (#code is the editor's next: not a read-only list, nor a Tab stop of its own)
      container.removeAttribute('role'); container.removeAttribute('aria-label'); container.removeAttribute('tabindex'); container.removeAttribute('aria-activedescendant');
    },
    setSource,
    // 'json' | 'yaml': how lines are highlighted
    setLanguage(lang) {
      highlight = lang === 'yaml' ? highlightYamlLine : highlightLine;
      rows = new Map();
      container.setAttribute('aria-label', (lang === 'yaml' ? 'YAML' : 'JSON') + ' source, read-only');
      render();
    },
    // (the first line shown, by its offset: Edit opens the editor there)
    topOffset() { if (!lineCount) return 0; const li = Math.min(lineCount - 1, Math.max(0, Math.floor(viewTop() / ROW_H))); return lineStarts[li]; },
    scrollToOffset(offset) {
      const li = lineOfOffset(offset);
      scrollToY(li * ROW_H - container.clientHeight / 3);
      render(); scrollToCol(li, offset);
    },
    scrollTopTo(offset) { scrollToY(lineOfOffset(offset) * ROW_H); render(); }, // (a line at the top, as it was: the editor's)
    selectRange(start, end) {
      selRange = { startLine: lineOfOffset(start), endLine: lineOfOffset(Math.max(start, end - 1)) };
      cursorLine = selRange.startLine;
      render();
    },
    // selectRange then scrollToOffset(start), drawn once (a tree move did
    // both: two renders, each forcing a layout)
    selectAndScroll(start, end, other = false) {
      if (other) tapped = null; // (not the node tapped here -- a tree row, chosen before the tap was answered: brought into view)
      selRange = { startLine: lineOfOffset(start), endLine: lineOfOffset(Math.max(start, end - 1)) };
      cursorLine = selRange.startLine;
      if (inPlace(cursorLine)) { render(); return; }
      scrollToY(selRange.startLine * ROW_H - container.clientHeight / 3);
      render(); scrollToCol(selRange.startLine, start);
    },
    clearSelection() { selRange = null; render(); },
    lineCol: (offset) => lineColAt(offset),
    clear() { src = ''; lineStarts = new Int32Array(0); lineCount = 0; errorLines = new Map(); rows = new Map(); selRange = null; tall.reset(); tall.size(0); layer.replaceChildren(); },
    get lineCount() { return lineCount; },
  };
}
// The character a click at (x, y) lands on, in el's text: the browser's own
// caret (a CJK character, an emoji or a tab is no one char's width), or -1
function caretAt(el, x, y) {
  const p = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null, r = !p && document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
  const node = p ? p.offsetNode : r && r.startContainer;
  return node && node.nodeType === 3 && el.contains(node) ? [node, p ? p.offset : r.startOffset] : null;
}
function caretIndex(el, x, y) {
  let node = null, off = 0;
  if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { node = p.offsetNode; off = p.offset; } }
  else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(x, y); if (r) { node = r.startContainer; off = r.startOffset; } }
  if (!node || !el.contains(node) || node.nodeType !== 3) return -1;
  // (the caret is the gap nearest the click: past the middle of a character,
  // the gap after it -- the character is the one left of that gap then)
  if (off > 0) {
    const r = document.createRange();
    r.setStart(node, off - 1); r.setEnd(node, off);
    const box = r.getBoundingClientRect();
    if (box.width && x >= box.left && x < box.right) off--;
  }
  let idx = 0;
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let t = w.nextNode(); t; t = w.nextNode()) { if (t === node) return idx + off; idx += t.length; }
  return -1;
}
