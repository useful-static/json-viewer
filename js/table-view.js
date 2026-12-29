// json.place table view (M2): a virtualized table for an array of objects.
// Columns and row windows come from the worker (tableWindow); only the visible
// rows are rendered. The main thread holds no tree. More rows than a browser
// lets an element be tall (1.4 M at 24 px in Chromium) scroll by tall-scroll.js.
import { tallScroll } from './tall-scroll.js';
import { cutText } from './limits.js'; // (a pair kept whole: slice(0, 200) left a lone surrogate)
import { hiddenRe } from './hidden.js';
import { modKey, keyLetter } from './keys.js';
import { rtlOnly } from './tree-view.js'; // (an all right-to-left cell cut at its own end: a long Arabic name showed its middle, the first words cut off)
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 44 : 24;
const WINDOW = 64;
const MIN_COL = 48, MAX_COL = 320, PAD = 18; // px; PAD: a cell's padding + border
const SIZE_ROWS = 30; // rows a column's width is measured over (all 64 x 1000 columns: seconds)
const COL_PAD = 4; // columns drawn past each side of the view

// a header as the cells show text: hidden characters by code point, line
// breaks and tabs as marks ("a\u200bb" and "ab" were two "ab" columns, the
// RLO key read "live")
const HIDDEN = hiddenRe(); // (hidden.js: the one list)
// ("" and " " both a blank header, "a" and "a " both a: quoted, as the graph does)
// (invisible characters escaped wherever they are -- "aㅤb" read "a b";
// a joiner or variation selector only where it joins -- after an emoji, a
// keycap, a virama, an ideograph, a Mongolian letter: "love❤️", a family
// emoji, a flag as written; "a\u200d" read "a". A space inside a key as
// written: "Prix\u00a0HT")
const INVIS = /(?! )(?!(?<=[^\s"])\p{Zs}(?=[^\s"]))(?!(?<=[\p{Extended_Pictographic}\u{1f3fb}-\u{1f3ff}#*0-9])[︎️])(?!(?<=[\p{Extended_Pictographic}️\u{1f3fb}-\u{1f3ff}])‍(?=\p{Extended_Pictographic}))(?!(?<=\p{M})‍)(?!(?<=\p{L})‍(?=[\p{L}\p{M}]))(?!(?<=[\p{L}\p{M}])‌(?=\p{L}))(?!(?<=\p{Ideographic})[\u{e0100}-\u{e01ef}])(?!(?<=[\p{Ideographic}\p{Sm}\p{Script=Myanmar}\p{Script=Phags_Pa}\p{Script=Manichaean}])[\ufe00-\ufe0d])(?!(?<=\p{Script=Mongolian})[᠋-᠍᠏])(?!(?<=[\u{1f3f4}\u{e0020}-\u{e007f}])[\u{e0020}-\u{e007f}])[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}⠀]/gu;
// (two keys alike but for their spaces -- "a b", "a\u00a0b", "a\u2000b" -- each
// space but U+0020 escaped: three "a b" columns were shown)
// (and alike but for a joiner or selector -- "ab" and "a\u200db", "東京" and "東\ufe01京":
// every invisible character of theirs escaped)
const INVIS_STRICT = /(?! )[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]/gu;
// (a key not composed -- "e\u0301" beside "é" -- its marks too; a composed one's kept: a virama escaped broke "क्ष")
const INVIS_STRICT_M = /(?! )[\p{C}\p{Z}\p{Default_Ignorable_Code_Point}\u2800\p{M}]/gu;
const clashes = (cols) => { const look = (c) => String(c).normalize('NFC').replace(/\r\n|[\r\n]/g, '\n').replace(/\p{Zs}/gu, ' ') /* (CR, LF, CRLF: each ⏎) */.replace(/[\u200c\u200d\ufe00-\ufe0f\u{e0100}-\u{e01ef}\u180b-\u180f]/gu, ''), n = new Map(); for (const c of cols) n.set(look(c), (n.get(look(c)) || 0) + 1); return new Set(cols.filter((c) => n.get(look(c)) > 1)); };
// (escaped where it is in the key, not in its JSON: "a\n\u00a0b" had its
// space read beside the "n" of "\n", kept)
const SHORT = { '\n': '\\n', '\t': '\\t', '\r': '\\r', '\b': '\\b', '\f': '\\f' }; // (as JSON writes them: "a\u0009b" for a tab)
const quoted = (k, strict) => {
  const re = strict ? (k.normalize('NFC') !== k ? INVIS_STRICT_M : INVIS_STRICT) : INVIS;
  re.lastIndex = 0;
  if (!(k === '' || /^\s|\s$/.test(k) || /^".*"$/s.test(k) || re.test(k) || strict)) return k; // (a key in quotes itself: "\"\"" read as "")
  // (a character the cells show their way -- a line break as ⏎, a hidden one as <U+…> -- left for
  // shownKey to show the same way: the header said "a\u202eb" over a cell's a<U+202E>b)
  const one = new RegExp(re.source, re.flags.replace('g', '')), hid = new RegExp(HIDDEN.source, HIDDEN.flags.replace('g', ''));
  // (look-alikes told apart -- strict -- a line break as its escape: "a\rb" and "a\nb" were both a⏎b)
  // (its first too when NFC changes it: "\u212b\u0301" beside "\u00c5\u0301")
  // (and a character composing otherwise -- "\u0958" is "\u0915\u093c" composed: alike, unmarked; by the cluster, not the
  // character: "\u1100\u1161" composes to "\uac00" though neither jamo alone changes -- all but its first escaped)
  const esc = new Set();
  if (strict && k.normalize('NFC') !== k) { let at = 0; for (const { segment: g } of new Intl.Segmenter().segment(k)) { const cs = [...g]; if (g.normalize('NFC') !== g) for (let j = 0; j < cs.length; j++) if (j > 0 || cs.length === 1 || cs[0].normalize('NFC') !== cs[0]) esc.add(at + j); at += cs.length; } }
  return '"' + [...k].map((ch, ci) => (/[\n\r\t]/.test(ch) ? (strict ? null : ch) : hid.test(ch) ? ch : null) ?? ( ch === '"' || ch === '\\' ? '\\' + ch : one.test(ch) || esc.has(ci) ? ch.split('').map((u) => SHORT[u] || '\\u' + u.charCodeAt(0).toString(16).padStart(4, '0')).join('') : ch)).join('') + '"';
};
const shownKey = (k0, strict) => ((k) => (k.length > 200 ? cutText(String(k), 200) + '…' : String(k)).replace(/\r\n|[\n\r]/g, '⏎').replace(/\t/g, '⇥').replace(HIDDEN, (c) => '<U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '>'))(quoted(String(k0), strict));
const NOT_ARRAY = 'Not an array. Close the table, select an array in the tree or the code, then open the table again.'; // (the table covers the tree: "select one in the tree" pointed at what it hid)
let tableSeq = 0;

// a grid of cells as a spreadsheet pastes it: a tab between cells, a line a row; a
// cell holding one of them, or a quote first, in quotes
const gridCell = (s) => (/[\t\n\r]|^"/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
export const gridText = (rows) => rows.map((r) => r.map((c) => gridCell(c ? c.text : '')).join('\t')).join('\n');
export const headerQuote = { quoted, clashes }; // (for the tests)
export function createTable(container, opts = {}) {
  const query = opts.query;
  let parts = [];
  let columns = [], colsKey = '';
  let total = 0;
  let template = '';
  let colX = null; // each column's left edge, px (and the right edge last)
  let colW = null, cellMeasure = null; // each column's width, px; a cell's text measured
  const cache = new Map();
  const inflight = new Set();
  let generation = 0;
  let shownCols = 0, rowsMode = false;

  const head = document.createElement('div');
  head.className = 'table-head';
  const body = document.createElement('div');
  body.className = 'table-body';
  const spacer = document.createElement('div');
  spacer.className = 'table-spacer';
  const layer = document.createElement('div');
  layer.className = 'table-layer';
  body.append(spacer, layer);
  const tall = tallScroll(body, spacer);
  // shown instead of an empty grid when the target is no array
  const note = document.createElement('p');
  note.className = 'table-note'; note.id = (container.id || 'table') + '-note';
  note.hidden = true;
  note.textContent = NOT_ARRAY;
  // (a document with syntax errors: its table is of the tree recovered -- said;
  // a guess showed as its data, columns "" and "]", a row short)
  const guess = document.createElement('p');
  guess.className = 'table-guess'; guess.hidden = true;
  // (no child of the grid to a screen reader -- a paragraph among its rows -- it describes the grid instead)
  guess.id = (container.id || 'table') + '-guess'; guess.setAttribute('aria-hidden', 'true');
  guess.textContent = 'The document has syntax errors — this table shows a guess at what was meant.';
  let guessed = false, noRows = false; const describe = () => { guess.hidden = !guessed || (!note.hidden && !noRows); /* (no table shown: nothing that is a guess -- it stood over "Not an array") */ const ids = [guess, note].filter((p) => !p.hidden).map((p) => p.id).join(' '); if (ids) container.setAttribute('aria-describedby', ids); else container.removeAttribute('aria-describedby'); };
  container.append(guess, head, note, body); // (above the body, which takes the pane's height)
  // (a table to a screen reader: its header a row of column headers, each row
  // and cell placed by its index -- only the rows and columns in view are drawn)
  container.setAttribute('role', 'grid');
  container.setAttribute('aria-readonly', 'true'); // (a view: its cells are not edited here)
  // (reached by Tab, moved through by the arrows -- a cell the cursor, Enter
  // picks it, Ctrl+C copies it: nothing in the table took the focus)
  container.tabIndex = 0;
  const idBase = 'tcell' + (++tableSeq) + '-';
  let cur = { r: -1, c: 0 };
  // a drag over cells that scrolls: the rows are drawn again under it, and the browser's selection lost its start -- from
  // row 3 to row 107 only rows 96 to 107 were copied, unsaid. The cell pressed and the one under the pointer are kept by
  // their places instead (grab), and the block between them is the selection (span) once the rows were drawn again; a
  // drag with no scroll stays the browser's own. (gen: of the array shown then)
  const BLOCK_MAX = 1500; // cells one copy reads
  let grab = null, span = null;
  const kept = () => (span && span.gen === generation ? span : null);
  const cellAt = (x, y) => {
    const b = body.getBoundingClientRect(), px = body.scrollLeft + Math.max(0, Math.min(body.clientWidth - 1, x - b.left)), py = tall.top() + Math.max(0, Math.min(body.clientHeight - 1, y - b.top));
    let c = 0; while (colX && c < shownCols - 1 && colX[c + 1] <= px) c++;
    return { r: grab && grab.r < 0 && y < b.top ? -1 : Math.max(0, Math.min(total - 1, Math.floor(py / ROW_H))), c }; // (-1: the header, for a drag begun on it)
  };
  // (cells selected by the browser, the rows about to be drawn again: they were let go of, and Ctrl+C took one cell. Kept
  // as a span of just those cells; drawn: the array's generation the rows drawn are of)
  let drawn = -1, hold = true; // (hold: not for a key that moves the cursor)
  // (ends: the cells a drag was begun and let go in. Begun right of a short value -- most of a number's cell -- the browser's
  // selection starts after it: the first cell came out blank, "copied 3 rows" said of it)
  let ends = null;
  const holdSelected = () => {
    if (grab || !hold || drawn !== generation) return;
    const sel = getSelection(), cells = selectedBlock(sel); if (!cells) return;
    const all = cells.flat().filter(Boolean), at = (c) => (c.head ? -1 : c.row);
    span = { r0: at(all[0]), r1: at(all[all.length - 1]), c0: 0, c1: shownCols - 1, gen: generation, cells, has: new Set(all.map((c) => at(c) + ',' + (c.head ? columns.indexOf(c.text) : c.index))) };
    sel.removeAllRanges();
  };
  // (the cells drawn, marked in place: drawn again between press and release, a click never came)
  const markSpan = () => { const s = kept(); for (const line of [head, ...layer.children]) { const r = Number(line.getAttribute('aria-rowindex')) - 2, on = !!s && r >= s.r0 && r <= s.r1; for (const el of line.children) { const j = Number(el.getAttribute('aria-colindex')) - 1; el.classList.toggle('picked', on && j >= s.c0 && j <= s.c1 && (!s.has || s.has.has(r + ',' + j))); } } };
  const track = () => {
    if (!grab) return;
    if (grab.gen !== generation) { grab = null; return; }
    if (tall.top() !== grab.top || body.scrollLeft !== grab.left) grab.redrawn = true;
    if (Math.hypot(grab.x - grab.x0, grab.y - grab.y0) > 3) grab.moved = true;
    // (below a short table's last row: the browser's selection ran from the first row there -- [3] to below [5] copied rows 0 to 3)
    const under = grab.moved && grab.r >= 0 && tall.top() + grab.y - body.getBoundingClientRect().top > total * ROW_H; if (under) grab.redrawn = true;
    if (!grab.redrawn || (!grab.moved && performance.now() - grab.at < 400)) return; // (a click while a wheel still scrolls: the rows went by under it -- 16 of them became a block)
    const e = cellAt(grab.x, grab.y);
    span = !under && e.r === grab.r && e.c === grab.c ? null : { r0: Math.min(e.r, grab.r), r1: Math.max(e.r, grab.r), c0: Math.min(e.c, grab.c), c1: Math.max(e.c, grab.c), gen: generation };
    markSpan();
  };
  // (a drag held still past an edge: Chromium scrolls on under it, by its own timer; Firefox's stops once the rows its
  // selection began in are drawn again -- 12 px on, 30 rows of 20,000. Scrolled here, only where the browser has not since the last look)
  let edge = 0;
  const pastEdge = () => {
    if (edge) return;
    let top0 = body.scrollTop, left0 = body.scrollLeft;
    const past = (v, lo, hi) => (v < lo ? v - lo : v > hi ? v - hi : 0), step = (d) => Math.sign(d) * Math.round(ROW_H * Math.min(10, 2 + Math.abs(d) / 10));
    edge = setInterval(() => {
      if (!grab) { clearInterval(edge); edge = 0; return; }
      const b = body.getBoundingClientRect(), dx = past(grab.x, b.left, b.left + body.clientWidth); let dy = past(grab.y, b.top, b.top + body.clientHeight);
      if (dy < 0 && grab.r < 0) dy = 0; // (begun on the header, still on it)
      if (dy && body.scrollTop === top0) body.scrollTop += step(dy);
      if (dx && body.scrollLeft === left0) body.scrollLeft += step(dx);
      top0 = body.scrollTop; left0 = body.scrollLeft;
    }, 100);
  };
  const dropSpan = () => { grab = null; hold = false; if (span) { span = null; markSpan(); } };
  let from = null; // (where the last drag over cells began, the cursor then: a Shift+click after it makes its block longer or shorter)
  const letGo = (e) => { hold = true; if (!grab) return; if (e) { grab.x = e.clientX; grab.y = e.clientY; } track(); if (grab && grab.moved && !grab.redrawn && grab.r >= 0 && !selectedBlock(getSelection())) { grab.redrawn = true; track(); } /* (over other cells, the browser's selection a caret still) */ if (grab && grab.moved && grab.r >= 0 && (kept() || selectedBlock(getSelection()))) from = { r: grab.r, c: grab.c, gen: generation, cr: cur.r, cc: cur.c }; grab = null; const s = kept(); if (s) { const off = () => { const sel = getSelection(); if (sel && kept() === s) { sel.removeAllRanges(); if (!container.contains(document.activeElement)) container.focus({ preventScroll: true }); } }; off(); setTimeout(off, 0); } }; // (the browser's own, over other rows, let go of; the focus too, which a drag let go of over the code had taken there: the cells marked, Ctrl+C copied the whole document)
  if (!container.getAttribute('aria-label')) container.setAttribute('aria-label', 'Table'); // (the pane's own name kept)
  head.setAttribute('role', 'row');
  head.setAttribute('aria-rowindex', '1');
  body.setAttribute('role', 'rowgroup'); layer.setAttribute('role', 'presentation'); spacer.setAttribute('role', 'presentation');
  // a cell clicked: its item (and member) selected in the tree and code --
  // the table only followed them
  // (a press on cells selected before lets go of them only after its click: a click, not a drag's end, picks the cell under
  // it -- nothing was picked, and Ctrl+C then took the cell picked before, as "copied cell")
  let downAt = null; const dragged = (e) => !!downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 3;
  // (slip: a cell pressed, the pointer let go a hair on, over another: the browser clicks the row or the grid, and marks from the
  // one to the other -- nothing was picked, and Ctrl+C took 2 rows x 4 columns. The cell pressed is the one clicked)
  let slip = null;
  layer.addEventListener('click', (e) => {
    if (kept()) return; // (the end of a drag that scrolled: a press lets go of the one before)
    const on = slip || e.target; if (slip) { slip = null; const s = getSelection(); if (s) s.removeAllRanges(); }
    const rowEl = on.closest && on.closest('.table-row'); if (!rowEl || !opts.onPick || !parts || ((e.shiftKey || dragged(e)) && selectedBlock(getSelection()))) return; /* (the end of a drag over a row's cells: no pick -- its rows drawn again, the selection was gone, and Ctrl+C took one cell) */
    const row = Number(rowEl.getAttribute('aria-rowindex')) - 2, cellEl = on.closest('.table-td');
    const j = cellEl ? Number(cellEl.getAttribute('aria-colindex')) - 1 : -1;
    if (j >= 0) cur = { r: row, c: j };
    opts.onPick({ parts, row, col: j >= 0 && j < shownCols ? columns[j] : null, index: j, text: cellEl ? cellEl.textContent : '', rowsMode });
  });
  const cellText = (r, c) => { const row = cache.get(r); return row && row[c] != null ? String(row[c]) : ''; };
  container.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && opts.onClose && !e.defaultPrevented) { e.stopPropagation(); opts.onClose(); return; } // (as the graph's: the table closed, the focus to the tree -- it stayed open)
    if (!note.hidden || !total || e.altKey) return;
    if (cur.r < 0) cur = { r: Math.max(0, selRow), c: 0 };
    // (Ctrl+A: the table's cells, as a drag over all of them selects -- the browser's took the page, and Ctrl+C then the
    // whole document's JSON, unsaid)
    if (modKey(e) && !e.shiftKey && keyLetter(e) === 'a') {
      e.preventDefault(); grab = null; from = null; span = { r0: 0, r1: total - 1, c0: 0, c1: shownCols - 1, gen: generation };
      const s = getSelection(); if (s) s.removeAllRanges(); markSpan(); return;
    }
    const page = Math.max(1, Math.floor(body.clientHeight / ROW_H) - 1), ctrl = e.ctrlKey || e.metaKey;
    let { r, c } = cur;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault(); dropSpan(); from = null; // (its node picked: Ctrl+C after it is that cell's, not a block's marked before)
      if (opts.onPick && parts) opts.onPick({ parts, row: r, col: c < shownCols ? columns[c] : null, index: c, text: cellText(r, c), rowsMode });
      return;
    }
    if (e.key === 'ArrowDown') r++; else if (e.key === 'ArrowUp') r--;
    else if (e.key === 'ArrowRight') c++; else if (e.key === 'ArrowLeft') c--;
    else if (e.key === 'PageDown') r += page; else if (e.key === 'PageUp') r -= page;
    else if (e.key === 'Home') { if (ctrl) r = 0; c = 0; } else if (e.key === 'End') { if (ctrl) r = total - 1; c = shownCols - 1; }
    else return;
    e.preventDefault();
    dropSpan(); from = null; // (Down then Up, or Up on the first row: the cursor where it was, and a Shift+click still took from the drag let go of)
    // (the cursor moved: a Select All over the grid let go -- Ctrl+C then copied the page, not the cell)
    { const s = getSelection(); if (s && !s.isCollapsed && s.containsNode && s.containsNode(container, true) && !container.contains(s.anchorNode)) s.removeAllRanges(); }
    cur = { r: Math.max(0, Math.min(total - 1, r)), c: Math.max(0, Math.min(shownCols - 1, c)) };
    showRow(cur.r);
    if (e.key === 'End' && columns.length > shownCols && colX && colX.length > cur.c) body.scrollLeft = Math.min(body.scrollWidth - body.clientWidth, colX[cur.c]); /* (the "+N more columns" header in view as far as the last column's start allows: End left it off the edge; all the way, a phone's last cell went off the left) */
    else if (colX && colX.length > cur.c + 1) { const L = colX[cur.c], R = colX[cur.c + 1]; if (L < body.scrollLeft) body.scrollLeft = L; else if (R > body.scrollLeft + body.clientWidth) body.scrollLeft = R - body.clientWidth; }
    render();
  });
  // the cells a text selection takes in, as rows of equal length (null: not in it, or no such
  // member); null for a selection within one cell -- that is its text -- or one not all in the grid
  function selectedBlock(sel) {
    if (!parts || !sel || !sel.rangeCount || sel.isCollapsed || !container.contains(sel.anchorNode) || !container.contains(sel.focusNode)) return null;
    const r0 = sel.getRangeAt(0), rows = []; let c0 = Infinity, c1 = -1, n = 0;
    const taken = (el) => {
      if (!r0.intersectsNode(el)) return false;
      if (!el.textContent) return !el.contains(r0.startContainer) && !el.contains(r0.endContainer);
      const x = document.createRange(); x.selectNodeContents(el);
      if (r0.compareBoundaryPoints(Range.START_TO_START, x) > 0) x.setStart(r0.startContainer, r0.startOffset);
      if (r0.compareBoundaryPoints(Range.END_TO_END, x) < 0) x.setEnd(r0.endContainer, r0.endOffset);
      return String(x) !== ''; // (a triple click ends at the start of the next cell: that one is not in it)
    };
    for (const line of [head, ...layer.children]) {
      const row = line === head ? -1 : Number(line.getAttribute('aria-rowindex')) - 2, cells = new Map();
      for (const el of line.children) {
        const j = Number(el.getAttribute('aria-colindex')) - 1;
        if (j < 0 || j >= shownCols || !(taken(el) || (ends && r0.intersectsNode(el) && ends.some((p) => p.r === row && p.c === j)))) continue;
        cells.set(j, row < 0 ? { head: true, text: String(columns[j]) } : { parts, row, col: columns[j], index: j, text: cellText(row, j), rowsMode });
        n++; c0 = Math.min(c0, j); c1 = Math.max(c1, j);
      }
      if (cells.size) rows.push(cells);
    }
    return n < 2 ? null : rows.map((m) => Array.from({ length: c1 - c0 + 1 }, (_, i) => m.get(c0 + i) || null));
  }
  // (Copy with no text selected in it: the cursor's cell -- heard on the
  // document while the grid has focus: a copy goes where the page's text
  // selection is, and one left in the editor took it -- Ctrl+C on a cell
  // copied the editor's "first")
  const onDoc = typeof document !== 'undefined' && typeof document.addEventListener === 'function';
  (onDoc ? document : container).addEventListener('copy', (e) => {
    if (onDoc && !(document.activeElement === container || container.contains(document.activeElement))) return;
    // (a selection in it, or one over it -- Select All with the grid focused: the page's text, not the cell)
    // (a drag that scrolled: its whole block, the rows no longer held read again; past BLOCK_MAX cells its first rows, said)
    { const s = kept(), sel = getSelection();
      if (s && parts && e.clipboardData && (!sel || sel.isCollapsed)) {
        if (s.cells) { e.clipboardData.setData('text/plain', gridText(s.cells)); e.preventDefault(); if (opts.onCopyBlock) opts.onCopyBlock(s.cells); return; }
        const p = parts, cs = columns, mode = rowsMode, cols = s.c1 - s.c0 + 1, of = s.r1 - s.r0 + 1, n = Math.min(of, Math.max(1, Math.floor(BLOCK_MAX / cols))), have = [];
        // (row -1: the header, a drag begun on it)
        const rowOf = (r, row) => Array.from({ length: cols }, (_, i) => { const j = s.c0 + i; return r < 0 ? { head: true, text: String(cs[j]) } : { parts: p, row: r, col: cs[j], index: j, text: row[j] != null ? String(row[j]) : '', rowsMode: mode }; });
        const headed = s.r0 < 0 ? [rowOf(-1)] : [], from = s.r0 + headed.length; have.push(...headed);
        for (let r = from; r < s.r0 + n; r++) if (cache.has(r)) have.push(rowOf(r, cache.get(r)));
        if (have.length) e.clipboardData.setData('text/plain', gridText(have)); e.preventDefault();
        if (opts.onCopyBlock) opts.onCopyBlock(have.length === n ? have : query.table(p, from, n - headed.length).then((res) => headed.concat(res.rows.map((row, i) => rowOf(from + i, row)))), { rows: n, of, cols, have: have.length });
        return;
      }
    }
    // (over several cells: a grid of them, as a spreadsheet takes one -- each cell came on a line of its own, cut and marked as drawn)
    { const block = selectedBlock(getSelection()); if (block && e.clipboardData) { e.clipboardData.setData('text/plain', gridText(block)); e.preventDefault(); if (opts.onCopyBlock) opts.onCopyBlock(block); return; } }
    const sel = getSelection(); if (sel && !sel.isCollapsed && (container.contains(sel.anchorNode) || (sel.containsNode && sel.containsNode(container, true)))) return;
    const t = cur.r >= 0 ? cellText(cur.r, cur.c) : '';
    // (a missing member's cell: said -- nothing was, the clipboard keeping what it had)
    if (!t && cur.r >= 0 && cache.has(cur.r) && opts.onCopyEmpty) { e.preventDefault(); e.stopImmediatePropagation(); opts.onCopyEmpty(); return; } // (stopped here: the editor's own copy, its selection left in it, put the whole array on the clipboard under "nothing copied")
    if (!t || !e.clipboardData) return;
    // (the value itself, read for it -- what the cell shows is cut at 120, its
    // line breaks and tabs marks, a string "null" quoted: those were copied)
    // (the text shown first, now -- a clipboard that refuses a later write kept nothing)
    e.clipboardData.setData('text/plain', t); e.preventDefault();
    if (opts.onCopy && parts) opts.onCopy({ parts, row: cur.r, col: cur.c < shownCols ? columns[cur.c] : null, index: cur.c, text: t, rowsMode });
  }, true);
  // (focused by a press: the click that follows sets the cursor -- drawn again
  // here, its rows replaced between press and release, the click never came)
  let pressed = false;
  // (a press on a cell only -- the header's took the cursor away; a cancelled touch kept it set)
  container.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; pressed = !!(e.target.closest && e.target.closest('.table-row')); }, true);
  // (until its click, not the release: a touch focuses after the finger is up -- the
  // first tap on a cell drew the rows again, its click lost; a press that ends
  // in no click let go of soon after)
  container.addEventListener('pointerdown', (e) => {
    if (e.button) return; // (the other button's menu: the block kept)
    if (e.target === body) { const b = body.getBoundingClientRect(); if (e.clientX - b.left >= body.clientWidth || e.clientY - b.top >= body.clientHeight) return; } // (its scrollbar, as a wheel: the block kept)
    dropSpan(); const el = e.pointerType === 'mouse' && !e.shiftKey && e.target.closest ? e.target.closest('.table-td, .table-th[aria-colindex]') : null;
    if (el && (layer.contains(el) || head.contains(el))) grab = { r: Number(el.parentNode.getAttribute('aria-rowindex')) - 2, c: Number(el.getAttribute('aria-colindex')) - 1, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: performance.now(), moved: false, top: tall.top(), left: body.scrollLeft, gen: generation, redrawn: false };
    // (Shift+press: the block from the cursor's cell to this one. A cell's click draws its rows again, the browser's caret in
    // it gone: its own took from the first row drawn, or from the code -- [5] then Shift+[8] copied rows 0 to 8, or the document)
    const to = e.pointerType === 'mouse' && e.shiftKey && e.target.closest ? e.target.closest('.table-td[aria-colindex]') : null;
    shifted = !!(to && layer.contains(to) && total);
    // (or from where a drag began, the cursor not moved since: [4] dragged to [6], then Shift+[9], copied from the cell clicked before the drag, or [9] alone)
    if (!shifted) from = null; const a = from && from.gen === generation && from.cr === cur.r && from.cc === cur.c ? from : cur;
    if (shifted && a.r >= 0) { grab = { r: a.r, c: a.c, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, at: 0, moved: true, top: tall.top(), left: body.scrollLeft, gen: generation, redrawn: true }; track(); }
  }, true);
  let shifted = false;
  container.addEventListener('mousedown', (e) => { if (!shifted || e.button) return; shifted = false; e.preventDefault(); const s = getSelection(); if (s) s.removeAllRanges(); container.focus({ preventScroll: true }); });
  if (typeof addEventListener === 'function') {
    addEventListener('pointermove', (e) => { if (!grab) return; if (!(e.buttons & 1)) { letGo(null); return; } grab.x = e.clientX; grab.y = e.clientY; track(); if (grab && grab.moved) pastEdge(); }, true);
    addEventListener('pointerup', (e) => {
      slip = null; const g = grab; if (!g || g.redrawn || g.r < 0 || Math.hypot(e.clientX - g.x0, e.clientY - g.y0) > 4.5) return;
      const el = layer.querySelector(`.table-row[aria-rowindex="${g.r + 2}"] [aria-colindex="${g.c + 1}"]`);
      if (el && !el.contains(document.elementFromPoint(e.clientX, e.clientY))) { slip = el; grab = null; hold = true; }
    }, true);
    addEventListener('pointerup', (e) => { ends = grab && !grab.redrawn && grab.moved ? [{ r: grab.r, c: grab.c }, cellAt(e.clientX, e.clientY)] : null; }, true);
    addEventListener('pointerup', letGo, true);
    // (a drag of text begun, a pen gone. What is marked stays marked: the press had let go of the hold on it, no release came, and
    // the focus drew the rows again -- the block gone, Ctrl+C then took row 0's first cell, "copied cell". WebKit: dragstart alone)
    for (const t of ['pointercancel', 'dragstart']) addEventListener(t, () => { grab = null; hold = true; }, true);
    addEventListener('click', () => { pressed = false; }, true);
    addEventListener('pointercancel', () => { pressed = false; }, true);
    addEventListener('pointerup', () => { setTimeout(() => { pressed = false; }, 400); }, true);
  }
  container.addEventListener('focus', () => { if (!pressed && cur.r < 0 && total) { cur = { r: Math.max(0, selRow), c: 0 }; render(); } });
  body.addEventListener('scroll', () => { head.scrollLeft = body.scrollLeft; requestAnimationFrame(render); });
  // (the columns drawn are those in view: a wider pane shows more of them --
  // drawn again on a resize, not only on a scroll)
  if (typeof ResizeObserver === 'function') {
    let lastW = -1, lastH = 0;
    new ResizeObserver(() => {
      const w = body.clientWidth, h = body.clientHeight;
      // (the pane made lower -- the window, a phone turned: the cursor's or the picked row, whole in view before, kept in view by the least scroll -- one cut by the top edge, its reader scrolled past it, jumped 10 rows)
      if (h && h < lastH) { const r = cur.r >= 0 ? cur.r : selRow, y = r * ROW_H, t = tall.top(); if (r >= 0 && r < total && y >= t - 1 && y + ROW_H <= t + lastH + 1 && y + ROW_H > t + h) { tall.scrollTo(Math.max(0, Math.min(y, y + ROW_H - h))); requestAnimationFrame(render); } }
      if (h > lastH) requestAnimationFrame(render); // (made higher: the rows it shows more of -- blank below until a scroll)
      if (h) lastH = h; // (0: hidden)
      if (w !== lastW) { lastW = w; requestAnimationFrame(render); }
    }).observe(body);
  }

  // each column as wide as its header and its first window's cells (clamped);
  // the last one also takes what is left of the pane. The body scrolls across
  // the whole width, and the header follows it.
  let measure = null;
  // (and the letter spacing the page has -- a reader's text-spacing style,
  // WCAG 1.4.12: the canvas measures without it, and headers were cut)
  function textWidth(text, font, sp = null) {
    if (!measure) measure = document.createElement('canvas').getContext('2d');
    measure.font = font;
    let w = measure.measureText(text).width;
    if (sp) { w += sp.ls * [...text].length; if (sp.ws) w += sp.ws * (text.match(/[ \u00a0]/g) || []).length; } // (and word spacing: "a b c d e f" was cut)
    return w;
  }
  const spacing = (cs) => ({ ls: parseFloat(cs.letterSpacing) || 0, ws: parseFloat(cs.wordSpacing) || 0 });
  function sizeColumns() {
    const bcs = getComputedStyle(body), hcs = getComputedStyle(head);
    // (from its parts: the shorthand reads "" in forced colours -- measured at
    // 12px sans-serif, a 23-digit number was cut)
    const fontOf = (cs) => `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    // (a cell's size is the header's -- both 12px in style.css; the body's 15px
    // made columns a quarter too wide -- in the body's weight)
    const cellFont = `${bcs.fontStyle} ${bcs.fontWeight} ${hcs.fontSize} ${bcs.fontFamily}`;
    const headFont = fontOf(hcs);
    const cls = spacing(bcs), hls = spacing(hcs);
    const cl = clashes(columns);
    const widths = columns.map((c, j) => {
      let w = textWidth(shownKey(c, cl.has(c)), headFont, hls);
      for (let i = 0; i < SIZE_ROWS; i++) { const row = cache.get(i); if (row && row[j] != null) w = Math.max(w, textWidth(String(row[j]).slice(0, 80), cellFont, cls)); }
      return Math.round(Math.min(MAX_COL, Math.max(MIN_COL, w + PAD)));
    });
    colW = widths; cellMeasure = (s) => textWidth(s, cellFont, cls);
    applyWidths();
  }
  // (the rows and columns drawn: a column wider there grows -- never narrower, as one scrolls;
  // sized on the first 30 rows alone, 1,000,000 records' "i" read "99…" at the end)
  function growColumns(first, last) {
    if (!colW || !cellMeasure) return;
    const [c0, c1] = colRange(colW.length);
    let grew = false;
    for (let i = first; i < last; i++) { const row = cache.get(i); if (row) for (let j = c0; j < c1 && j < row.length; j++) {
      if (row[j] == null || colW[j] >= MAX_COL) continue;
      const s = String(row[j]).slice(0, 80);
      if (s.length * 16 + PAD <= colW[j]) continue; // (no character wider: not measured -- every cell of 64 rows x 1000 columns took seconds)
      const w = Math.round(Math.min(MAX_COL, cellMeasure(s) + PAD));
      if (w > colW[j]) { colW[j] = w; grew = true; }
    } }
    if (!grew) return;
    // (the cursor's cell in view stays so: PageDown into wider rows left it past the right edge)
    const seen = cur.r >= first && cur.r < last && colX && colX.length > cur.c + 1 && colX[cur.c] >= body.scrollLeft && colX[cur.c + 1] <= body.scrollLeft + body.clientWidth;
    applyWidths();
    if (seen) showCol(cur.c);
  }
  function applyWidths() {
    const widths = colW;
    const full = widths.reduce((a, b) => a + b, 0);
    colX = new Float64Array(widths.length + 1);
    for (let j = 0; j < widths.length; j++) colX[j + 1] = colX[j] + widths[j];
    template = widths.map((w, j) => j === widths.length - 1 ? `minmax(${w}px, 1fr)` : `${w}px`).join(' ');
    head.style.gridTemplateColumns = template;
    head.style.paddingRight = (body.offsetWidth - body.clientWidth) + 'px'; // (the body's scrollbar: so both scroll as far)
    layer.style.minWidth = spacer.style.width = full + 'px';
  }

  function rebuildHead() {
    const cl = clashes(columns);
    head.replaceChildren(...columns.map((c, j) => {
      const el = document.createElement('span');
      el.className = 'table-th';
      // (the "+N more columns" note is no column of the table, and a row holds
      // cells only: hidden there, said as the table's description)
      if (j < shownCols) { el.setAttribute('role', 'columnheader'); el.setAttribute('aria-colindex', String(j + 1)); } else el.setAttribute('aria-hidden', 'true');
      el.textContent = j < shownCols ? shownKey(c, cl.has(c)) : c; el.title = c.length > 1000 ? cutText(c, 1000) + "…" : c; // (the whole name: a 200-character key was cut at 320 px)
      if (j < shownCols) rtlOnly(el);
      return el;
    }));
    if (columns.length > shownCols) container.setAttribute('aria-description', columns[columns.length - 1]); else container.removeAttribute('aria-description');
    sizeColumns();
  }

  function fetchWindow(from) {
    const gen = generation;
    const key = gen + ':' + from; // (a window of a target since replaced is not this one's)
    if (inflight.has(key)) return;
    inflight.add(key);
    query.table(parts, from, WINDOW).then((res) => {
      inflight.delete(key);
      if (gen !== generation) return;
      const shape = (res.columnsTotal || 0) + ':' + String(res.columns); // (a change past the shown columns: the count)
      const fresh = shape !== colsKey || !template;
      colsKey = shape;
      // (a short window is the array's end: a total past it would ask for it again, and again)
      // (past the first TABLE_MAX_COLS: said, in a last header cell)
      const more = (res.columnsTotal || 0) - res.columns.length;
      shownCols = res.columns.length; rowsMode = !!res.rowsMode;
      columns = more > 0 ? res.columns.concat(`+${more.toLocaleString('en-US')} more columns — Export CSV has all`) : res.columns; total = res.rows.length < WINDOW ? Math.min(res.total, from + res.rows.length) : res.total;
      // (an empty array: said -- an empty grid of one "value" column was all)
      const empty = from === 0 && res.total === 0 && columns.length > 0;
      if (note.firstElementChild && note.contains(document.activeElement)) container.focus(); // (on a button of the list drawn again: the focus fell to the page, Escape closing nothing)
      note.textContent = empty ? 'An empty array — no rows.' : NOT_ARRAY;
      note.hidden = columns.length > 0 && !empty; noRows = empty; describe(); // (heard with the region's name: "Document table" alone was)
      if (!note.hidden && !empty && opts.onNotArray) opts.onNotArray(note);
      if (empty) { columns = []; shownCols = 0; }
      container.setAttribute('role', note.hidden ? 'grid' : 'region'); // (the note is a paragraph: no child of a table)
      head.setAttribute('role', note.hidden ? 'row' : 'none'); body.setAttribute('role', note.hidden ? 'rowgroup' : 'none'); // (nor rows in a region)
      res.rows.forEach((row, i) => cache.set(from + i, row));
      // (the cursor within the rows and columns there are: past them after an edit, Enter picked nothing)
      if (cur.r >= 0 && total > 0) cur = { r: Math.min(cur.r, total - 1), c: Math.max(0, Math.min(cur.c, shownCols - 1)) };
      // (the rows far from here dropped: scrolled to the end of 100k rows x 1000
      // columns, it held 395 MB, and 84 MB after the table closed)
      if (cache.size > 6 * WINDOW) for (const k of cache.keys()) if (k < from - 2 * WINDOW || k > from + 3 * WINDOW) cache.delete(k);
      tall.size(total * ROW_H); // (first: the header's padding reads the body's scrollbar)
      if (fresh) rebuildHead();
      // (the outer table taken for a cell of an array row, but its rows not read by position -- objects among them: the row's own array instead, its cell not in a column here)
      if (pendingCol != null && fallback && columns.indexOf(pendingCol) < 0) { const f = fallback; fallback = null; pendingCol = null; this_.setTarget(f.arr, f.row, f.col); return; }
      fallback = null;
      if (pendingCol != null) { const i = columns.indexOf(pendingCol); if (i >= 0 && cur.r >= 0) { cur.c = i; showCol(i); } pendingCol = null; }
      if (pendingRow >= 0 && note.hidden) { const r = pendingRow; pendingRow = -1; showRow(r); }
      if (note.hidden) { container.setAttribute('aria-rowcount', String(total + 1)); container.setAttribute('aria-colcount', String(shownCols)); /* (the columns in it: 1500 said, 1000 reachable -- the rest are the grid's description) */ } else { container.removeAttribute('aria-rowcount'); container.removeAttribute('aria-colcount'); }
      render();
    }).catch(() => inflight.delete(key));
  }

  // the columns [c0, c1) the body shows (by their left edges), with COL_PAD
  // more on each side; every column before the widths are known
  function colRange(n) {
    if (!colX || colX.length < n + 1) return [0, n]; // (a row may be short of the header: its last cell says how many more columns)
    const L = body.scrollLeft, R = L + body.clientWidth;
    let lo = 0, hi = n;
    while (lo < hi) { const m = (lo + hi) >> 1; if (colX[m + 1] <= L) lo = m + 1; else hi = m; }
    let c1 = lo;
    while (c1 < n && colX[c1] < R) c1++;
    return [Math.max(0, lo - COL_PAD), Math.min(n, c1 + COL_PAD)];
  }
  let selRow = -1, pendingRow = -1, pendingCol = null, fallback = null, this_ = null; // (pendingCol: the member's column, once the columns are read)
  // (the cursor's column scrolled into view: column 41 set, the table left at column 1, no cursor cell drawn)
  function showCol(c) {
    if (!colX || colX.length <= c + 1) return;
    const L = colX[c], R = colX[c + 1];
    if (L < body.scrollLeft) body.scrollLeft = L; else if (R > body.scrollLeft + body.clientWidth) body.scrollLeft = R - body.clientWidth;
  }
  function showRow(r) {
    const y = r * ROW_H, t = tall.top(), h = body.clientHeight;
    if (y < t || y + ROW_H > t + h) tall.scrollTo(Math.max(0, y - Math.floor(h / 3)));
  }
  let staleW = false;
  function render() {
    if (staleW && body.scrollLeft === 0 && columns.length) { staleW = false; sizeColumns(); } // (sized here: no fetch comes to size them) // (an edit made while scrolled sideways: its widths, back at the start -- a narrowed column stayed 320 px)
    tall.size(total * ROW_H); // (the view's height and the zoom are in it)
    const top = tall.top(), h = body.clientHeight, shift = body.scrollTop - top;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(total, Math.ceil((top + h) / ROW_H) + 4);
    growColumns(first, last); // (before the rows take the template)
    const frag = document.createDocumentFragment();
    let needFrom = -1;
    for (let i = first; i < last; i++) {
      const row = cache.get(i);
      const el = document.createElement('div');
      el.className = 'table-row';
      el.setAttribute('role', 'row'); el.setAttribute('aria-rowindex', String(i + 2));
      if (i === selRow) { el.classList.add('selected'); el.setAttribute('aria-current', 'true'); } // (aria-selected on a table's row is not exposed)
      el.style.top = i * ROW_H + shift + 'px';
      el.style.height = ROW_H + 'px';
      el.style.gridTemplateColumns = template;
      if (row) {
        // (the columns in view, and a few either side: each placed in its own
        // grid column -- a row of 1000 cells was 680 ms a scroll step)
        const [c0, c1] = colRange(row.length);
        const cells = [];
        for (let j = c0; j < c1; j++) {
          const cell = row[j];
          const c = document.createElement('span');
          c.className = 'table-td';
          c.setAttribute('role', 'gridcell'); c.setAttribute('aria-colindex', String(j + 1)); c.setAttribute('aria-readonly', 'true'); // (the grid read-only, each cell said editable)
          if (i === cur.r && j === cur.c) { c.id = idBase + i + '-' + j; c.classList.add('cursor'); } // (an id per cell: one id moved along, the active descendant never changed -- no move said)
          c.style.gridColumnStart = String(j + 1);
          c.style.gridRowStart = '1';
          c.textContent = cell;
          rtlOnly(c);
          // (said in words: "[2]" read as brackets, a missing member as blank -- a string of that look is quoted, so these are never one)
          { const m = /^([[{])(\d+)[\]}]$/.exec(cell); if (m) { const n = Number(m[2]).toLocaleString('en-US'); /* (the label's language's grouping: de-DE read "array, 1.234.567 items") */ c.setAttribute('aria-label', m[1] === '{' ? `object, ${n} ${m[2] === '1' ? 'key' : 'keys'}` : `array, ${n} ${m[2] === '1' ? 'item' : 'items'}`); } else if (cell === '') c.setAttribute('aria-label', 'no such member'); }
          c.title = cell; /* (cut as shown; Enter or Ctrl+C gives the whole value) */
          cells.push(c);
        }
        el.replaceChildren(...cells);
      } else {
        el.classList.add('pending');
        if (needFrom < 0) needFrom = Math.floor(i / WINDOW) * WINDOW;
      }
      frag.append(el);
    }
    holdSelected(); layer.replaceChildren(frag); drawn = generation;
    if (grab) { grab.redrawn = true; track(); } else if (span) markSpan();
    if (cur.r >= 0 && document.getElementById(idBase + cur.r + '-' + cur.c)) container.setAttribute('aria-activedescendant', idBase + cur.r + '-' + cur.c); else container.removeAttribute('aria-activedescendant');
    if (needFrom >= 0) fetchWindow(needFrom);
  }

  return (this_ = {
    // (row: the item selected -- scrolled to and marked: a search result's
    // row 350 put the table back at row 0, no row marked)
    // (closed, or opened again: a block marked before let go of -- Ctrl+C then copied it, not the cell picked since)
    drop() { dropSpan(); },
    forget() { parts = null; },
    get target() { return parts; }, // (the array shown: an edit's refresh and the CSV keep to it)
    setGuess(on) {
      guessed = !!on;
      describe();
      guess.textContent = on === 'values' ? 'The YAML has values JSON cannot hold — this table shows them as converted (a value JSON has no form for is null, a repeated key its last).' : 'The document has syntax errors — this table shows a guess at what was meant.';
    },
    // (col: the selected member's column -- a cell picked, Graph, then Table put the cursor on the first)
    setTarget(p, row = -1, col = null, alt = null) {
      if (alt && col != null && total > 0 && JSON.stringify(p) === JSON.stringify(parts) && columns.length && columns.indexOf(col) < 0) { this.setTarget(alt.arr, alt.row, alt.col); return; } // (shown already, its rows not by position: the row's own array)
      // (another cell than the cursor's -- a search's hit, a value clicked in the code: a block marked before let go of. The cursor's own is its click's, come late: a drag since kept)
      if (total > 0 && JSON.stringify(p) === JSON.stringify(parts)) { selRow = row; if (row >= 0) { const was = cur; showRow(row); const i = col != null ? columns.indexOf(col) : -1; if (cur.r !== row || i >= 0) cur = { r: row, c: i >= 0 ? i : Math.max(0, cur.c) }; if (cur.r !== was.r || cur.c !== was.c) dropSpan(); if (i >= 0) showCol(i); } render(); return; }
      selRow = row; pendingRow = row; pendingCol = col; fallback = alt; cur = { r: row, c: 0 };
      generation++; parts = p; cache.clear(); columns = []; colsKey = ''; total = 0; template = ''; colX = null; colW = null; note.hidden = true; describe(); container.setAttribute('role', 'grid');
      head.replaceChildren(); layer.replaceChildren(); tall.size(0); spacer.style.width = '1px'; layer.style.minWidth = '';
      tall.reset(); body.scrollLeft = 0; head.scrollLeft = 0;
      fetchWindow(0);
    },
    // the same target after an edit: its rows read again where the view is
    // (setTarget starts it over at the top)
    refresh(p, { alt = null, col = null } = {}) {
      // (the row's own array shown -- the outer's rows not by position -- kept: an edit started it over each time)
      if (alt && JSON.stringify(alt.arr) === JSON.stringify(parts)) p = alt.arr;
      else if (JSON.stringify(p) !== JSON.stringify(parts)) { this.setTarget(p); return; }
      // (the outer shown, a value of a row selected: read again, its column checked -- an edit that put an object
      // among the rows left the value in no cell)
      else if (alt && col != null) { pendingCol = col; fallback = alt; }
      generation++; cache.clear(); if (body.scrollLeft === 0) { template = ''; colW = null; } else staleW = true; // (scrolled sideways: kept -- sized again, the columns in view moved -- until back at the left edge)
      // (sized again: an edit's narrower values kept the old text's widths, 320 px for "b")
      fetchWindow(Math.floor(tall.top() / ROW_H / WINDOW) * WINDOW);
    },
    clear() { guessed = false; cur = { r: -1, c: 0 }; generation++; parts = []; cache.clear(); columns = []; colsKey = ''; total = 0; template = ''; colX = null; colW = null; note.hidden = true; describe(); container.setAttribute('role', 'grid'); head.replaceChildren(); layer.replaceChildren(); tall.size(0); },
  });
}