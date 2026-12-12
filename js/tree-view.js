// json.place tree view (M1.1): the main thread holds no tree. Expanded
// containers are known by path + child count; the row list is a small set of
// segments (tree-model), and only the visible window's descriptors are fetched
// from the worker. A 570k-child array is one segment and a 64-item fetch, not
// 570k row objects. Selection carries paths, so there is no O(n) pathOf.
import { formatPath } from './path.js';
import { buildModel, segmentAt, rowIndexForPath, parentPathOf } from './tree-model.js';

const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 44 : 24;
const WINDOW = 64;
const MAX_CACHED_CONTAINERS = 200;

export function createTree(container, opts = {}) {
  const query = opts.query;
  const onSelect = opts.onSelect || (() => {});
  let rootDesc = null;
  let expanded = new Map();
  let model = { segments: [], totalRows: 0, childRowStart: new Map() };
  const cache = new Map();
  const inflight = new Set();
  let selectedPath = null;
  let cursorRow = 0;
  let generation = 0;

  const spacer = document.createElement('div');
  spacer.className = 'tree-spacer';
  const layer = document.createElement('div');
  layer.className = 'tree-layer';
  container.append(spacer, layer);
  container.tabIndex = 0;
  container.setAttribute('role', 'tree');
  container.addEventListener('scroll', () => requestAnimationFrame(render));

  const entryFor = (parts, desc, index, parentPath) => ({
    parts, path: formatPath(parts), type: desc.type, size: desc.size ?? 0, index, parentPath, desc,
  });
  const containerType = (path) => path === '' ? (rootDesc && rootDesc.type) : (expanded.get(path) || {}).type;
  const cacheGet = (path, i) => { const m = cache.get(path); return m ? m.get(i) : undefined; };
  function cachePut(path, items) {
    let m = cache.get(path);
    if (!m) { m = new Map(); cache.set(path, m); if (cache.size > MAX_CACHED_CONTAINERS) cache.delete(cache.keys().next().value); }
    for (const it of items) m.set(it.index, it);
  }
  function rebuild() { model = buildModel(rootDesc, expanded); spacer.style.height = model.totalRows * ROW_H + 'px'; render(); }

  function fetchWindow(path, parts, from, count) {
    const key = path + '|' + from + '|' + count;
    if (inflight.has(key)) return;
    inflight.add(key);
    const gen = generation;
    query.children(parts, from, count).then((res) => {
      inflight.delete(key);
      if (gen !== generation) return;
      cachePut(path, res.items);
      render();
    }).catch(() => inflight.delete(key));
  }

  function summary(desc) {
    if (!desc) return '…';
    if (desc.type === 'object') return `{${desc.size}}`;
    if (desc.type === 'array') return `[${desc.size}]`;
    return desc.preview;
  }

  function render() {
    const top = container.scrollTop, h = container.clientHeight;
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
        if (item) { desc = item.desc; parts = [...seg.parts, item.key !== undefined ? { key: item.key } : { index: childIndex }]; label = item.key !== undefined ? item.key : String(childIndex); }
        else {
          label = containerType(seg.path) === 'object' ? '…' : String(childIndex);
          const n = need.get(seg.path) || { parts: seg.parts, min: childIndex, max: childIndex };
          n.min = Math.min(n.min, childIndex); n.max = Math.max(n.max, childIndex); need.set(seg.path, n);
        }
      }
      const path = parts ? formatPath(parts) : null;
      const hasChildren = desc && (desc.type === 'object' || desc.type === 'array') && desc.size > 0;
      const isOpen = path !== null && expanded.has(path);
      const el = document.createElement('div');
      el.className = 'tree-row' + (path !== null && path === selectedPath ? ' selected' : '');
      el.style.top = row * ROW_H + 'px';
      el.style.height = ROW_H + 'px';
      el.style.paddingLeft = 8 + depth * 14 + 'px';
      el.setAttribute('role', 'treeitem');
      el.setAttribute('aria-level', String(depth + 1));
      if (hasChildren) el.setAttribute('aria-expanded', String(isOpen));
      if (path !== null && path === selectedPath) el.setAttribute('aria-selected', 'true');
      const toggle = document.createElement('span');
      toggle.className = 'tree-toggle' + (hasChildren ? '' : ' leaf');
      toggle.textContent = hasChildren ? (isOpen ? '▾' : '▸') : '';
      const key = document.createElement('span'); key.className = 'tree-key'; key.textContent = label;
      const val = document.createElement('span'); val.className = 'tree-val t-' + (desc ? desc.type : 'pending'); val.textContent = summary(desc);
      el.append(toggle, key, val);
      // a collapsed object says which one it is (its name, id...: hint.js)
      if (desc && desc.hint && !isOpen) { const h = document.createElement('span'); h.className = 'tree-hint'; h.textContent = desc.hint; el.append(h); }
      if (hasChildren) toggle.addEventListener('click', (ev) => { ev.stopPropagation(); toggleRow(parts, desc, childIndex, seg); });
      el.addEventListener('click', () => { if (parts && desc) { cursorRow = row; selectedPath = formatPath(parts); onSelect(parts, desc); render(); } });
      el.addEventListener('dblclick', () => { if (hasChildren) toggleRow(parts, desc, childIndex, seg); });
      frag.append(el);
    }
    layer.replaceChildren(frag);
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
    const path = formatPath(parts);
    if (expanded.has(path)) expanded.delete(path);
    else expanded.set(path, entryFor(parts, desc, index, seg.root ? null : parentPathOf(parts)));
    rebuild();
  }

  function ensureVisible(row) {
    const y = row * ROW_H;
    if (y < container.scrollTop) container.scrollTop = y;
    else if (y + ROW_H > container.scrollTop + container.clientHeight) container.scrollTop = y + ROW_H - container.clientHeight;
  }

  container.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      cursorRow = Math.min(model.totalRows - 1, Math.max(0, cursorRow + (e.key === 'ArrowDown' ? 1 : -1)));
      const at = segmentAt(model.segments, cursorRow);
      if (at) {
        const { seg, childIndex } = at;
        let desc = null, parts = null;
        if (seg.root) { desc = rootDesc; parts = []; }
        else if (seg.single) { desc = seg.single.desc; parts = seg.single.parts; }
        else { const item = cacheGet(seg.path, childIndex); if (item) { desc = item.desc; parts = [...seg.parts, item.key !== undefined ? { key: item.key } : { index: childIndex }]; } else fetchWindow(seg.path, seg.parts, Math.floor(childIndex / WINDOW) * WINDOW, WINDOW); }
        if (desc && parts) { selectedPath = formatPath(parts); onSelect(parts, desc); }
      }
      ensureVisible(cursorRow); render();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const at = segmentAt(model.segments, cursorRow);
      if (!at) return;
      const { seg, childIndex } = at;
      let desc = null, parts = null;
      if (seg.root) { desc = rootDesc; parts = []; }
      else if (seg.single) { desc = seg.single.desc; parts = seg.single.parts; }
      else { const item = cacheGet(seg.path, childIndex); if (item) { desc = item.desc; parts = [...seg.parts, item.key !== undefined ? { key: item.key } : { index: childIndex }]; } }
      if (!desc || !(desc.type === 'object' || desc.type === 'array') || !desc.size) return;
      e.preventDefault();
      const path = formatPath(parts);
      const want = e.key === 'ArrowRight';
      if (want !== expanded.has(path)) toggleRow(parts, desc, childIndex, seg);
    }
  });

  return {
    setRoot(desc) {
      generation++; rootDesc = desc; expanded = new Map(); cache.clear(); selectedPath = null; cursorRow = 0;
      if (desc && (desc.type === 'object' || desc.type === 'array')) {
        expanded.set('', entryFor([], desc, 0, null));
        rebuild();
        if (desc.size > 0 && desc.size <= 40) {
          const gen = generation;
          query.children([], 0, desc.size).then((res) => {
            if (gen !== generation) return;
            cachePut('', res.items);
            for (const it of res.items) if (it.desc.type === 'object' || it.desc.type === 'array') {
              const parts = it.key !== undefined ? [{ key: it.key }] : [{ index: it.index }];
              expanded.set(formatPath(parts), entryFor(parts, it.desc, it.index, ''));
            }
            rebuild();
          }).catch(() => {});
        }
      } else rebuild();
    },
    updateRoot(desc) {
      generation++; rootDesc = desc; cache.clear();
      const rootEntry = expanded.get('');
      if (rootEntry && desc) { rootEntry.desc = desc; rootEntry.size = desc.size ?? 0; rootEntry.type = desc.type; }
      rebuild();
    },
    async select(parts) {
      const loc = await query.locate(parts);
      if (!loc) return null;
      if (!expanded.has('') && rootDesc) expanded.set('', entryFor([], rootDesc, 0, null));
      for (const a of loc.ancestors) if (!expanded.has(a.path)) expanded.set(a.path, { parts: a.parts, path: a.path, type: a.type, size: a.size, index: a.index, parentPath: parentPathOf(a.parts), desc: a.desc });
      const parentPath = parentPathOf(parts);
      const last = parts[parts.length - 1];
      // (the root is no child: cached as one it took its first child's row)
      if (parts.length) cachePut(parentPath, [{ index: loc.index, key: last.key !== undefined ? last.key : undefined, desc: loc.desc }]);
      selectedPath = formatPath(parts);
      rebuild();
      const row = parts.length === 0 ? 0 : rowIndexForPath(model, parentPath, loc.index);
      if (row != null) { cursorRow = row; ensureVisible(row); }
      render();
      onSelect(parts, loc.desc);
      return loc.desc;
    },
    clear() { generation++; rootDesc = null; expanded = new Map(); cache.clear(); model = { segments: [], totalRows: 0, childRowStart: new Map() }; selectedPath = null; spacer.style.height = '0px'; layer.replaceChildren(); },
  };
}