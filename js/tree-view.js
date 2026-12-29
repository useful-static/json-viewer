// json.place tree view (M1.1): the main thread holds no tree. Expanded
// containers are known by path + child count; the row list is a small set of
// segments (tree-model), and only the visible window's descriptors are fetched
// from the worker. A 570k-child array is one segment and a 64-item fetch, not
// 570k row objects. Selection carries paths, so there is no O(n) pathOf.
import { partsKey } from './path.js';
import { tallScroll } from './tall-scroll.js';
import { buildModel, segmentAt, rowIndexForPath, parentPathOf } from './tree-model.js';
import { hiddenRe } from './hidden.js';
import { fold } from './fuzzy.js';
// (a character that draws nothing -- NUL, a zero-width space, a BOM, a bidi
// control -- by its code point, <U+0000> (a \\u0000 was the same as the text \\u0000): keys "k", "k\u0000" and "k\u200b" were three rows
// called k; the joiners an emoji is made of are left as they are)
// ("{3}" and "[2]" too, as the table and graph have it: unquoted they read as an object's and an array's sizes)
const LOOKS_TYPED = /^(?:|null|true|false|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?(?:NaN|Infinity)|\{\d+\}|\[\d+\])$/;
const QUOTED = /^"[^]*"$/; // (a text that is itself in quotes: quoted again, told from the quotes put round "10" and " x")
const HIDDEN = new RegExp(`${hiddenRe().source}|[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]`, 'g'); // (hidden.js: the one list; and half a surrogate pair -- "\ud800" and "\ud801" were one �)
export const showHidden = (t) => (HIDDEN.test(t) ? (HIDDEN.lastIndex = 0, t.replace(HIDDEN, (c) => '<U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '>')) : t);

// (a text all right-to-left -- Arabic, Hebrew, no left-to-right letter -- laid out as one: cut at its own end, its
// first words kept. A mixed one stays in the row's direction: "שלום https://…" so cut lost the address's start)
// (by the right-to-left ranges, not a list of scripts: Adlam, Mandaic, Samaritan were read as left to right)
const RTL_L = /(?=[\p{L}\p{N}\p{Sc}])[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u, LTR_L = /(?![\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}])\p{L}/u;
const rtlOnly = (el) => { const s = el.textContent.slice(0, 2000); if (RTL_L.test(s) && !LTR_L.test(s)) el.dir = 'rtl'; };
export { rtlOnly }; // (the table's cells and headers too)

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 44 : 24;
const WINDOW = 64;
const MAX_CACHED_CONTAINERS = 200;

const LABEL_MAX = 1000;
const capLabel = (t) => (t.length > LABEL_MAX ? t.slice(0, LABEL_MAX - (t.charCodeAt(LABEL_MAX - 1) >= 0xd800 && t.charCodeAt(LABEL_MAX - 1) < 0xdc00 ? 1 : 0)) + '…' : t); // (not half an emoji)
export function createTree(container, opts = {}) {
  const query = opts.query;
  const onSelect = opts.onSelect || (() => {});
  const onNoMatch = opts.onNoMatch || (() => {}); // (type-ahead found no row: said -- 100,001 keys, "z" did nothing)
  let rootDesc = null;
  let expanded = new Map();
  let model = { segments: [], totalRows: 0, childRowStart: new Map() };
  const cache = new Map();
  const inflight = new Set();
  let selectedPath = null;
  let cursorRow = 0;
  // the selected node's place (its parent's path and its index there, or the
  // root): the keyboard row is found from it again whenever the rows renumber
  // -- a container above it folded, members added before it by an edit
  let selAt = null;
  // (an open container's row is a segment of its own, at its index: null
  // for it lost the keyboard row -- a fold above moved it off the selection)
  const placeOf = (r) => (r.seg.root ? { parentPath: null, index: 0, parts: [] } : r.seg.single ? { parentPath: r.seg.path, index: r.seg.from, parts: r.seg.single.parts } : { parentPath: r.seg.path, index: r.childIndex, parts: r.parts });
  // the folded containers holding the selection (their places and depths):
  // the keyboard goes on from the deepest one in view -- one kept, folding
  // an outer one and unfolding it again lost the inner one
  let foldedAt = [];
  const rowAt = (at) => (at.parentPath === null ? 0 : rowIndexForPath(model, at.parentPath, at.index));
  function cursorFromSelection() {
    if (!selAt) return;
    const row = rowAt(selAt);
    if (row != null) { cursorRow = row; foldedAt = []; return; }
    let best = null, bestDepth = -1;
    foldedAt = foldedAt.filter((f) => f.depth < selAt.parts.length && partsKey(selAt.parts.slice(0, f.depth)) === f.path); // (another node selected since: not its)
    for (const f of foldedAt) { const r = rowAt(f); if (r != null && f.depth > bestDepth) { best = r; bestDepth = f.depth; } }
    cursorRow = best != null ? best : Math.min(cursorRow, Math.max(0, model.totalRows - 1)); // (inside a folded container)
  }
  let pendingRow = null; // the keyboard cursor's row, not yet fetched: selected when its window arrives
  let drawnAt = 0; // (the reading the open containers' places are of: behind generation while they are read again)
  let generation = 0, docs = 0; // (docs: the documents shown, an edit of one not counted)

  const spacer = document.createElement('div');
  spacer.className = 'tree-spacer';
  const layer = document.createElement('div');
  layer.className = 'tree-layer';
  container.append(spacer, layer);
  container.tabIndex = 0;
  // (a narrow pane -- a phone's -- scrolled across when a row's 240 px past its indent pass its edge: 9 levels in, its value was off a 320 px pane)
  container.setAttribute('role', 'tree');
  const idBase = 'jp-tree-row-';
  container.addEventListener('scroll', () => requestAnimationFrame(render));
  // (a row drawn again, or moved, between the press and its release -- the first document's editor come in, the pane made shorter: the
  // element pressed is gone from under the pointer, and the browser gives its click to nobody -- the row stayed unselected, and
  // Copy value took the whole document. The pointer held still, the same document: the click goes to that node's row. Not a
  // finger's: its click is looked for after the release)
  let down = null, slip = null; // (slip: the row whose arrow was pressed, the pointer let go a hair beside it: the browser clicks the row then, not the arrow)
  container.addEventListener('pointerdown', (e) => {
    const el = e.button === 0 && e.pointerType !== 'touch' && e.target instanceof Element ? e.target.closest('.tree-row') : null;
    down = el && el.jpPath != null ? { el, path: el.jpPath, docs, toggle: !!e.target.closest('.tree-toggle'), x: e.clientX, y: e.clientY, top: container.scrollTop } : null;
  });
  addEventListener('pointerup', (e) => {
    const d = down; down = null;
    far = false; if (d && (Math.abs(e.clientX - d.x) > 4 || Math.abs(e.clientY - d.y) > 4)) { const at = document.elementFromPoint(e.clientX, e.clientY), r = at && at.closest('.tree-row'); far = !r || r.jpPath !== d.path; }
    slip = d && d.toggle && e.target instanceof Element && d.el.contains(e.target) && !e.target.closest('.tree-toggle') && Math.abs(e.clientX - d.x) <= 4 && Math.abs(e.clientY - d.y) <= 4 ? d.path : null;
    if (!d || d.docs !== docs || (e.target instanceof Node && d.el.contains(e.target)) || Math.abs(e.clientX - d.x) > 4 || Math.abs(e.clientY - d.y) > 4) return;
    if (container.scrollTop !== d.top) return; // (scrolled meanwhile, by the wheel: let go over another row -- an arrow out of sight folded its node)
    const el = [...layer.children].find((r) => r.jpPath === d.path);
    if (el) (d.toggle ? el.querySelector('.tree-toggle') : el).click();
  }, true);
  addEventListener('pointercancel', () => { down = null; }, true);
  // (Firefox: a drag that marks text keeps the pointer for the row pressed -- the release and the click are that row's, wherever
  // it is let go. It was selected and drawn again, the mark gone, and Ctrl+C copied its value: no click, as in the others)
  let far = false;
  container.addEventListener('click', (e) => { if (far && e.detail) { far = false; e.stopPropagation(); } }, true);
  // (a row clicked: its value is what Ctrl+C takes. A mark the press made on its way -- 4 px down, into the next row; Shift held
  // -- stood, and WebKit copied it: "zed\n99" for 99, unsaid. One drawn over several rows is no click, and stays)
  const dropMark = () => { const s = getSelection(); if (s && !s.isCollapsed && (container.contains(s.anchorNode) || container.contains(s.focusNode))) s.removeAllRanges(); };

  const entryFor = (parts, desc, index, parentPath) => ({
    parts, path: partsKey(parts), type: desc.type, size: desc.size ?? 0, index, parentPath, desc,
  });
  const containerType = (path) => path === '' ? (rootDesc && rootDesc.type) : (expanded.get(path) || {}).type;
  const cacheGet = (path, i) => { const m = cache.get(path); return m ? m.get(i) : undefined; };
  // (-> how many rows it added)
  function cachePut(path, items) {
    let m = cache.get(path);
    if (!m) { m = new Map(); cache.set(path, m); if (cache.size > MAX_CACHED_CONTAINERS) cache.delete(cache.keys().next().value); }
    let added = 0;
    for (const it of items) { if (!m.has(it.index)) added++; m.set(it.index, it); }
    return added;
  }
  // (the rows renumber: a keyboard row still waiting for its window is dropped)
  // (more rows than a browser lets an element be tall: tall-scroll.js)
  const tall = tallScroll(container, spacer);
  // (rows drawn for the pane's height: one hidden -- a table or graph over it
  // -- has none, and drew 4 rows; shown again, or resized, it draws again,
  // the keyboard row in view)
  let lastH = -1, movedHidden = false;
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => {
    const h = container.clientHeight;
    if (h === lastH) return;
    const was = lastH; lastH = h;
    if (!model.totalRows) return;
    // (shown again: to the selection only if it changed while hidden -- a
    // graph click; else where it was scrolled)
    if (was <= 0 && h > 0 && movedHidden) ensureVisible(cursorRow);
    // (made shorter -- a note or panel put in above it after a reload's select --
    // the keyboard row kept in view if it was: it ended under the pane's foot)
    else if (was > h && h > 0 && cursorRow >= 0) { const y = cursorRow * ROW_H, top = viewTop(); if (y >= top && y + ROW_H <= top + was) ensureVisible(cursorRow); }
    if (h > 0) movedHidden = false;
    render();
  }).observe(container);
  const sizeSpacer = () => tall.size(model.totalRows * ROW_H);
  const viewTop = tall.top;
  function rebuild() { pendingRow = null; model = buildModel(rootDesc, expanded); sizeSpacer(); cursorFromSelection(); render(); }

  function fetchWindow(path, parts, from, count) {
    const key = path + '|' + from + '|' + count;
    if (inflight.has(key)) return;
    inflight.add(key);
    const gen = generation;
    query.children(parts, from, count).then((res) => {
      inflight.delete(key);
      if (gen !== generation) return;
      // (a window that adds no row -- past a container's end -- renders
      // nothing new: rendering again would ask for it again, forever)
      // (nothing new -- another window's answer, its rows brought by a wider one: the row waited for still
      // waits for its own window, or is here now. Dropped, held ArrowUp left the cursor on items[24699] and
      // the path, Copy, on items[24960], unsaid)
      if (!cachePut(path, res.items)) { if (pendingRow !== null) { const r = rowInfo(pendingRow); if (r && r.desc && r.parts) selectRow(pendingRow); } return; }
      if (pendingRow !== null) selectRow(pendingRow);
      render();
    }).catch(() => { inflight.delete(key); pendingRow = null; });
  }

  function summary(desc) {
    if (!desc) return rootDesc ? '…' : 'no value'; // (an empty document, or comments alone: "$ …" stood for good, as a row still being read)
    if (desc.type === 'object') return `{${desc.size}}`;
    if (desc.type === 'array') return `[${desc.size}]`;
    // (a row is one line: a string's line breaks show as ⏎)
    // (a string that reads as another type -- "10", "true", "null", "" --
    // quoted, as in the table: "s 10" and "n 10" were the same row to a
    // reader, and apart only by colour on the screen)
    if (desc.type === 'string') { const t = String(desc.preview); return LOOKS_TYPED.test((t.endsWith('…') ? t.slice(0, -1) : t).trim()) || QUOTED.test(t) ? JSON.stringify(t) : t.replace(/\r\n|[\n\r]/g, '⏎').replace(/\t/g, '⇥'); } // (a tab as the graph and table show it: whitespace that looked a space)
    return desc.preview;
  }

  function render() {
    sizeSpacer(); // (the view's height and the zoom are in it)
    const top = viewTop(), h = container.clientHeight, shift = container.scrollTop - top;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(model.totalRows, Math.ceil((top + h) / ROW_H) + 4);
    const need = new Map();
    const frag = document.createDocumentFragment();
    for (let row = first; row < last; row++) {
      const at = segmentAt(model.segments, row);
      if (!at) continue;
      const { seg, childIndex } = at;
      let desc = null, label, parts = null, depth = seg.depth;
      if (seg.root) { desc = rootDesc; label = 'root'; parts = []; depth = 0; }
      else if (seg.single) { const e = seg.single; desc = e.desc; parts = e.parts; label = lastLabel(e.parts); }
      else {
        const item = cacheGet(seg.path, childIndex);
        if (item) { desc = item.desc; parts = [...seg.parts, item.key !== undefined ? (item.nth ? { key: item.key, nth: item.nth } : { key: item.key }) : { index: childIndex }]; label = item.key !== undefined ? item.key : String(childIndex); }
        else {
          label = containerType(seg.path) === 'object' ? '…' : String(childIndex);
          const n = need.get(seg.path) || { parts: seg.parts, min: childIndex, max: childIndex };
          n.min = Math.min(n.min, childIndex); n.max = Math.max(n.max, childIndex); need.set(seg.path, n);
        }
      }
      const path = parts ? partsKey(parts) : null;
      const hasChildren = desc && (desc.type === 'object' || desc.type === 'array') && desc.size > 0;
      const isOpen = path !== null && expanded.has(path);
      const el = document.createElement('div');
      el.className = 'tree-row' + (path !== null && path === selectedPath ? ' selected' : '');
      el.style.top = row * ROW_H + shift + 'px';
      el.style.height = ROW_H + 'px';
      el.style.paddingLeft = 8 + depth * 14 + 'px';
      // (room past its indent: 100 levels in, the row's box was the pane's
      // width, its highlight left of its content, the key cut to "l…")
      el.style.minWidth = 8 + depth * 14 + 240 + 'px';
      el.setAttribute('role', 'treeitem');
      el.id = idBase + row; el.jpPath = path;
      el.setAttribute('aria-level', String(depth + 1));
      // (the row's place among its siblings: of the rows in the DOM only, a reader
      // said "9 of 33" in an array of 10,000)
      { const pe = seg.root ? null : expanded.get(seg.path); if (seg.root) { el.setAttribute('aria-setsize', '1'); el.setAttribute('aria-posinset', '1'); } else if (pe) { el.setAttribute('aria-setsize', String(pe.size)); el.setAttribute('aria-posinset', String(childIndex + 1)); } }
      if (hasChildren) el.setAttribute('aria-expanded', String(isOpen));
      if (path !== null && path === selectedPath) el.setAttribute('aria-selected', 'true');
      const toggle = document.createElement('span');
      toggle.className = 'tree-toggle' + (hasChildren ? '' : ' leaf');
      toggle.setAttribute('aria-hidden', 'true'); // (aria-expanded says it; "▸" was read in every name)
      toggle.textContent = hasChildren ? (isOpen ? '▾' : '▸') : '';
      const key = document.createElement('span'); key.className = 'tree-key'; if (label === '') { key.classList.add('tree-empty'); label = '""'; } else if (typeof label === 'string' && QUOTED.test(label)) { if (label === '""') key.classList.add('tree-empty'); label = JSON.stringify(label.length > LABEL_MAX ? label.slice(0, LABEL_MAX) : label); } // (a key that is two quotes, told from the empty one) // (an empty key: nothing was shown before the value)
      { const k = showHidden(capLabel(String(label)).replace(/\r\n|[\n\r]/g, '⏎').replace(/\t/g, '⇥')); key.textContent = typeof label === 'string' && /^\s|\s$/.test(label) ? '"' + k + '"' : k; } // (" lead" quoted, as the graph's: a leading space unseen) // (one line, as a value's; cut as a value is -- 8 keys of 1 MiB froze the page 4 s)
      if (typeof label === 'string') rtlOnly(key);
      const val = document.createElement('span'); val.className = 'tree-val t-' + (desc ? desc.type : 'pending'); val.textContent = desc && desc.type === 'string' ? showHidden(summary(desc)) : summary(desc); if (desc && desc.type === 'string') rtlOnly(val);
      el.append(toggle, key, val);
      // (a value's type in words: "n 3" and "s \"3\"" were one to a reader, who skips quotes)
      if (desc && ['string', 'number', 'boolean', 'null'].includes(desc.type)) { const w = document.createElement('span'); w.className = 'sr-only'; w.textContent = ', ' + desc.type; el.append(w); }
      // (a container's count in words to a reader: "beta {2}" was read "beta left brace 2 right brace")
      if (desc && (desc.type === 'object' || desc.type === 'array')) { val.setAttribute('aria-hidden', 'true'); const w = document.createElement('span'); w.className = 'sr-only'; const n = desc.size; w.textContent = desc.type === 'object' ? `, object, ${n.toLocaleString('en-US')} ${n === 1 ? 'key' : 'keys'}` : `, array, ${n.toLocaleString('en-US')} ${n === 1 ? 'item' : 'items'}`; el.append(w); }
      // a collapsed object says which one it is (its name, id...: hint.js)
      // (shown as keys and values are: a U+202E drew "gnp.exe" as "exe.png")
      if (desc && desc.hint && !isOpen) { const h = document.createElement('span'); h.className = 'tree-hint'; h.textContent = showHidden(String(desc.hint).replace(/\r\n|[\n\r\u2028\u2029]/g, '⏎')); rtlOnly(h); el.append(h); }
      if (hasChildren) toggle.addEventListener('click', (ev) => { ev.stopPropagation(); dropMark(); toggleRow(parts, desc, childIndex, seg); });
      const drawn = generation; // (an edit read since, this row not yet: its place is an older text's -- by how many readings, said to onSelect)
      if (hasChildren) el.addEventListener('click', (ev) => { const s = slip; slip = null; if (s === null || s !== path) return; ev.stopImmediatePropagation(); dropMark(); toggleRow(parts, desc, childIndex, seg); });
      el.addEventListener('click', () => { if (parts && desc) { moves++; pendingRow = null; cursorRow = row; selectedPath = partsKey(parts); const r = rowInfo(row); selAt = r ? placeOf(r) : null; onSelect(parts, desc, generation - (seg.single ? drawnAt : drawn)); render(); } });
      el.addEventListener('click', dropMark);
      // (not on the toggle -- its two clicks toggled it already: two quick taps
      // of ▾ ended folded; the row itself is always re-rendered by then -- each
      // click renders -- so its target is checked, not whether it is in the page)
      // (by the second click, not a dblclick: Firefox gives none to a row no longer in the page -- nothing opened or closed
      // there. A click on the toggle does not come here)
      el.addEventListener('click', (ev) => { if (ev.detail === 2 && hasChildren) toggleRow(parts, desc, childIndex, seg); });
      frag.append(el);
    }
    layer.replaceChildren(frag);
    // (the row the arrow keys are on, for a screen reader: the focus stays on
    // the tree, and nothing was said as they moved)
    if (cursorRow >= first && cursorRow < last && document.getElementById(idBase + cursorRow)) container.setAttribute('aria-activedescendant', idBase + cursorRow);
    else container.removeAttribute('aria-activedescendant');
    for (const [path, n] of need) {
      const from = Math.floor(n.min / WINDOW) * WINDOW;
      const count = Math.min(WINDOW * 4, Math.ceil((n.max - from + 1) / WINDOW) * WINDOW);
      fetchWindow(path, n.parts, from, count);
    }
  }

  function lastLabel(parts) {
    if (!parts.length) return 'root';
    const p = parts[parts.length - 1];
    return p.key !== undefined ? p.key : String(p.index);
  }

  function toggleRow(parts, desc, index, seg) {
    if (!desc || !(desc.type === 'object' || desc.type === 'array') || !desc.size) return;
    const path = partsKey(parts);
    if (expanded.has(path)) {
      expanded.delete(path);
      // (the selection inside what folds: the keyboard goes on from the
      // folded container's row -- the old row number was some other node)
      if (selAt && selAt.parts.length > parts.length && partsKey(selAt.parts.slice(0, parts.length)) === path) foldedAt.push({ ...(seg.root ? { parentPath: null, index: 0 } : { parentPath: parentPathOf(parts), index }), depth: parts.length, path });
    } else {
      expanded.set(path, entryFor(parts, desc, index, seg.root ? null : parentPathOf(parts)));
      foldedAt = foldedAt.filter((f) => f.path !== path);
    }
    rebuild();
  }

  function ensureVisible(row) {
    const y = row * ROW_H, top = viewTop();
    if (y < top) tall.scrollTo(y);
    else if (y + ROW_H > top + container.clientHeight) tall.scrollTo(y + ROW_H - container.clientHeight);
    // (and across: a row 100 levels in sits at x 1408 -- the pane looked
    // empty, the selection off to the right)
    requestAnimationFrame(() => {
      const el = document.getElementById(idBase + row); if (!el) return;
      const x = parseFloat(el.style.paddingLeft) || 0, w = container.clientWidth;
      if (x < container.scrollLeft || x + Math.min(240, w - 40) > container.scrollLeft + w) /* (its value too, on any pane: past 80 only, a 481 px pane kept the value off it) */ container.scrollLeft = Math.max(0, x - Math.min(40, w / 4));
    });
  }

  // a row's node: { seg, childIndex, desc, parts } (desc and parts null while its window is unfetched)
  function rowInfo(row) {
    const at = segmentAt(model.segments, row);
    if (!at) return null;
    const { seg, childIndex } = at;
    if (seg.root) return { seg, childIndex, desc: rootDesc, parts: [] };
    if (seg.single) return { seg, childIndex, desc: seg.single.desc, parts: seg.single.parts };
    const item = cacheGet(seg.path, childIndex);
    return { seg, childIndex, desc: item ? item.desc : null, parts: item ? [...seg.parts, item.key !== undefined ? (item.nth ? { key: item.key, nth: item.nth } : { key: item.key }) : { index: childIndex }] : null };
  }
  function selectRow(row) {
    const r = rowInfo(row);
    if (!r) return;
    if (r.desc && r.parts) { pendingRow = null; selectedPath = partsKey(r.parts); selAt = placeOf(r); onSelect(r.parts, r.desc, r.seg.single ? generation - drawnAt : 0); render(); }
    else if (!r.seg.root && !r.seg.single) { pendingRow = row; fetchWindow(r.seg.path, r.seg.parts, Math.floor(r.childIndex / WINDOW) * WINDOW, WINDOW); }
  }
  // (moves by the user -- a key, a click: a selection asked for before one,
  // and found after it, does not undo it -- select)
  let moves = 0;
  function goTo(row) {
    if (!model.totalRows) return;
    moves++;
    cursorRow = Math.min(model.totalRows - 1, Math.max(0, row));
    ensureVisible(cursorRow);
    selectRow(cursorRow);
    render();
  }
  const isOpenable = (desc) => desc && (desc.type === 'object' || desc.type === 'array') && desc.size > 0;

  // the ARIA tree keys: Up/Down a row, PageUp/PageDown a screen, Home/End the
  // ends; Right opens a closed node, else steps into its first child; Left
  // closes an open node, else steps out to its parent
  let typed = '', typedAt = 0, typedIn = null, burst = '';
  function typeAhead(ch, word = null) {
    const now = Date.now();
    if (word == null) burst = now - typedAt > 700 ? ch : burst + ch; // (all the keys of this burst, past a word's restart: "k99" then "99" were said apart)
    typed = now - typedAt > 700 ? ch : typed + ch; typedAt = now;
    const want = fold(typed), n = model.totalRows; // (folded as Search folds: "e" passed é-key by)
    // (an array's children are their indexes, fetched or not: digits go to that
    // one -- the rows not fetched were passed over, "123456" ended at $[56])
    if (/^\d+$/.test(typed)) {
      // (chosen at its first digit, kept for the rest: "15" from $.arr[0]
      // went to $.arr[1] on the "1", then looked in $.arr[1], 15 items long)
      let holder = typed.length > 1 && typedIn !== null ? expanded.get(typedIn) : null;
      if (!holder) {
        const r0 = rowInfo(cursorRow);
        const own = r0 && r0.parts && expanded.get(partsKey(r0.parts));
        holder = own && own.type === 'array' ? own : r0 && !r0.seg.root ? expanded.get(r0.seg.path) : null;
      }
      typedIn = holder ? holder.path : null;
      if (holder && holder.type === 'array') {
        const k = Number(typed);
        if (k < holder.size) { const row = rowIndexForPath(model, holder.path, k); if (row != null) { onNoMatch(null); goTo(row); } }
        else onNoMatch(typed);
        return;
      }
    }
    // (from the next row for a first letter -- the same letter again goes on -- from this one as the word grows;
    // rows not fetched yet are passed over, at most 5,000 looked at)
    const from = typed.length === 1 ? cursorRow + 1 : cursorRow;
    let unseen = n > 5000;
    // (the letter as typed first, then those that fold as it does: "ø" went to "ordre", "đ" to "data", past the keys with them)
    const own = typed.toLowerCase(); let near = -1;
    for (let k = 0; k < Math.min(n, 5000); k++) {
      const row = (from + k) % n, r = rowInfo(row);
      if (!r) unseen = true;
      if (!r || !r.parts || !r.parts.length) continue;
      const last = r.parts[r.parts.length - 1];
      const name = String(last.key !== undefined ? last.key : last.index);
      if (fold(name).startsWith(want)) { if (own === want || name.toLowerCase().startsWith(own)) { onNoMatch(null); goTo(row); return; } if (near < 0) near = row; }
    }
    if (near >= 0) { onNoMatch(null); goTo(near); return; }
    // (no row for the word: the last letter alone, from the next row -- "g" then "z" found nothing)
    // (a space ending a word that found nothing is no new word: " " alone went to a key " lead")
    if (ch === ' ') { typed = typed.slice(0, -1); return; }
    if (typed.length > 1) { const w = word ?? typed; typed = ''; typedAt = 0; typeAhead(ch, w); return; }
    // (said once for a word -- "zzz" was said three times -- naming what was typed, not its last key)
    // (each key's miss replaces the last, said once the burst has ended (main.js): "zzz" was said three times; a
    // 2 s memory kept a new burst silent and "qxw" said as "q")
    const said = burst.trimEnd() || (word ?? typed);
    onNoMatch(/^(.)\1+$/u.test(said) ? [...said][0] : said, unseen); // (a key held: "qqqqqqqqqq" named as "q")
  }
  container.addEventListener('keydown', (e) => {
    // (Alt+Left and Alt+Right are the browser's Back and Forward, a Mac's Cmd+Left and Right too, Alt+Home its home page, Ctrl+PgUp and
    // PgDn its tabs: they moved in the tree instead. The code, the table and the graph leave them already)
    if (e.altKey || e.metaKey || (e.ctrlKey && /^Page/.test(e.key))) return;
    const page = Math.max(1, Math.floor(container.clientHeight / ROW_H) - 1);
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
    if (step !== undefined) { e.preventDefault(); goTo(cursorRow + step); return; }
    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); goTo(e.key === 'Home' ? 0 : model.totalRows - 1); return; }
    // (type-ahead, as the ARIA tree pattern has it: the next row whose key starts with what was typed)
    // (letters and digits only: "?" is the page's help, taken here it never opened)
    if ((/^[\p{L}\p{N}_$@.#:~+-]$/u.test(e.key) || (e.key === ' ' && typed && Date.now() - typedAt <= 700)) && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); typeAhead(e.key); return; } // (a space inside a word typed: "key w" reaches "key with space" -- alone it is no letter)
    // (Enter opens or closes the row, as a click on its toggle; * opens its siblings is not had here)
    if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; } // (held: once -- it opened and closed over and over, left as the last repeat had it)
    if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) { const r0 = rowInfo(cursorRow); if (r0 && r0.desc && r0.parts && isOpenable(r0.desc)) { e.preventDefault(); toggleRow(r0.parts, r0.desc, r0.childIndex, r0.seg); } return; }
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const r = rowInfo(cursorRow);
    if (!r || !r.desc || !r.parts) return;
    e.preventDefault();
    const open = isOpenable(r.desc) && expanded.has(partsKey(r.parts));
    if (e.key === 'ArrowRight') {
      if (!isOpenable(r.desc)) return;
      if (open) goTo(cursorRow + 1);
      else toggleRow(r.parts, r.desc, r.childIndex, r.seg);
    } else if (open) toggleRow(r.parts, r.desc, r.childIndex, r.seg);
    else if (r.parts.length) {
      const up = r.parts.slice(0, -1);
      const entry = expanded.get(partsKey(up));
      const row = up.length === 0 ? 0 : entry ? rowIndexForPath(model, parentPathOf(up), entry.index) : null;
      if (row != null) goTo(row);
    }
  });

  return {
    setRoot(desc) {
      drawnAt = ++generation; docs++; rootDesc = desc; expanded = new Map(); cache.clear(); selectedPath = null; selAt = null; cursorRow = 0; pendingRow = null; tall.reset(); // (a new document starts at its top)
      if (desc && (desc.type === 'object' || desc.type === 'array')) {
        expanded.set('', entryFor([], desc, 0, null));
        rebuild();
        if (desc.size > 0 && desc.size <= 40) {
          const gen = generation;
          query.children([], 0, desc.size).then((res) => {
            if (gen !== generation) return;
            cachePut('', res.items);
            for (const it of res.items) if (it.desc.type === 'object' || it.desc.type === 'array') {
              const parts = it.key !== undefined ? [it.nth ? { key: it.key, nth: it.nth } : { key: it.key }] : [{ index: it.index }];
              expanded.set(partsKey(parts), entryFor(parts, it.desc, it.index, ''));
            }
            rebuild();
          }).catch(() => {});
        }
      } else rebuild();
    },
    // (the same document edited: every open container read again -- its size,
    // type and place may have changed; one gone or no longer a container
    // closes)
    updateRoot(desc) {
      const gen = ++generation; rootDesc = desc; cache.clear();
      const rootEntry = expanded.get('');
      if (rootEntry && desc) { rootEntry.desc = desc; rootEntry.size = desc.size ?? 0; rootEntry.type = desc.type; }
      const open = [...expanded].filter(([p]) => p !== '').sort((a, b) => a[1].parts.length - b[1].parts.length); // (a parent before what is in it)
      const sel = selAt && selAt.parentPath !== null ? selAt : null;
      if (!open.length && !sel) { drawnAt = gen; rebuild(); return Promise.resolve(); }
      const r0 = sel ? rowIndexForPath(model, sel.parentPath, sel.index) : null, seen = r0 != null && container.clientHeight > 0 && r0 * ROW_H >= viewTop() && (r0 + 1) * ROW_H <= viewTop() + container.clientHeight;
      const selLoc = sel ? query.locate(sel.parts).catch(() => null) : Promise.resolve(null);
      const nth = new Map(open.map(([p], i) => [p, i]));
      const items = open.map(([, e]) => { const up = nth.get(e.parentPath) ?? -1; return { up, parts: up < 0 ? e.parts : e.parts.slice(-1) }; });
      return Promise.all([selLoc, open.length ? query.locateAll(items).catch(() => []) : []]).then(([sl, locs]) => {
        if (gen !== generation) return;
        drawnAt = gen;
        if (sel && selAt === sel) { if (sl) sel.index = sl.index; else selAt = null; } // (its place now: members may have come before it)
        for (const [i, [p, e]] of open.entries()) {
          const loc = locs[i];
          if (!loc || !isOpenable(loc.desc)) { expanded.delete(p); continue; }
          Object.assign(e, { desc: loc.desc, size: loc.desc.size ?? 0, type: loc.desc.type, index: loc.index });
        }
        rebuild();
        // (the selected row, in sight before and moved by the edit: still in sight -- a Repair done again left it 300 rows off)
        if (seen && selAt === sel) { const r1 = rowIndexForPath(model, sel.parentPath, sel.index); if (r1 != null && r1 !== r0) { ensureVisible(r1); render(); } }
      });
    },
    // (quiet: the tree marks it, no onSelect -- an edit renamed the selected key, the caret stays where it is typed)
    // (stay: the view is not scrolled to it)
    async select(parts, { quiet = false, stay = false } = {}) {
      const moves0 = moves, doc = docs;
      const loc = await query.locate(parts);
      // (an empty document: no root yet, its top selected all the same -- typed into, its first row stood unmarked under the bar's $)
      if (!loc && !parts.length && doc === docs && moves === moves0) { selectedPath = partsKey(parts); selAt = { parentPath: null, index: 0, parts }; }
      if (!loc || doc !== docs) return null; // (another document since, or New: the last one's node was marked in the new tree, or drawn behind the start page)
      // (the user moved while it was looked for -- End pressed as a 10M-item
      // array showed, the load's selection of the top came after and undid it:
      // theirs stands)
      if (moves !== moves0) return loc.desc;
      if (parts.length && !expanded.has('') && rootDesc) expanded.set('', entryFor([], rootDesc, 0, null)); // (the root itself chosen: folded, it stays so -- a Format opened it again)
      // (an ancestor's own place in its parent: the step before it -- a.index
      // is the next step's place inside it)
      loc.ancestors.forEach((a, i) => {
        if (!expanded.has(a.path)) expanded.set(a.path, { parts: a.parts, path: a.path, type: a.type, size: a.size, index: i ? loc.ancestors[i - 1].index : 0, parentPath: parentPathOf(a.parts), desc: a.desc });
      });
      const parentPath = parentPathOf(parts);
      const last = parts[parts.length - 1];
      // (the root is no child: cached as one it took its first child's row)
      if (parts.length) cachePut(parentPath, [{ index: loc.index, key: last.key !== undefined ? last.key : undefined, ...(last.nth ? { nth: last.nth } : {}), desc: loc.desc }]); // (nth: which of a repeated key)
      selectedPath = partsKey(parts);
      selAt = { parentPath: parts.length ? parentPath : null, index: parts.length ? loc.index : 0, parts };
      rebuild();
      const row = parts.length === 0 ? 0 : rowIndexForPath(model, parentPath, loc.index);
      pendingRow = null;
      if (row != null) { cursorRow = row; if (!stay) ensureVisible(row); }
      if (!container.clientHeight) movedHidden = true;
      render();
      if (!quiet) onSelect(parts, loc.desc);
      return loc.desc;
    },
    clear() { drawnAt = ++generation; docs++; rootDesc = null; expanded = new Map(); cache.clear(); model = { segments: [], totalRows: 0, childRowStart: new Map() }; selectedPath = null; selAt = null; pendingRow = null; tall.reset(); tall.size(0); layer.replaceChildren(); container.removeAttribute('aria-activedescendant'); },
  };
}