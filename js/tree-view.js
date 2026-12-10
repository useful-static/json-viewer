// json.place tree view: a virtualized, lazily-expanded tree. Only the rows in
// the viewport are rendered, so a document with millions of nodes stays
// responsive. Expansion state is keyed by path so it survives a re-format.
import { formatPath, pathOf } from './path.js';

const ROW_H = 24;

export function createTree(container, opts = {}) {
  const onSelect = opts.onSelect || (() => {});
  let root = null;
  let rows = [];
  const expanded = new Set();
  let selectedPath = null;

  const spacer = document.createElement('div');
  spacer.className = 'tree-spacer';
  const layer = document.createElement('div');
  layer.className = 'tree-layer';
  container.append(spacer, layer);
  container.tabIndex = 0;
  container.setAttribute('role', 'tree');
  container.addEventListener('scroll', () => requestAnimationFrame(render));

  function summary(node) {
    switch (node.type) {
      case 'object': return `{${node.size}}`;
      case 'array': return `[${node.size}]`;
      case 'string': return JSON.stringify(node.value.length > 80 ? node.value.slice(0, 80) + '…' : node.value);
      case 'number': return node.raw;
      case 'boolean': return String(node.value);
      case 'null': return 'null';
      default: return 'invalid';
    }
  }

  function flatten() {
    rows = [];
    if (!root) return;
    const walk = (node, depth, parts, label) => {
      const path = formatPath(parts);
      const hasChildren = (node.type === 'object' || node.type === 'array') && node.size > 0;
      const isOpen = expanded.has(path);
      rows.push({ node, depth, path, label, hasChildren, isOpen });
      if (hasChildren && isOpen) {
        if (node.type === 'object') {
          for (const c of node.children) walk(c.node, depth + 1, [...parts, { key: c.key ?? '' }], c.key ?? '(invalid)');
        } else {
          node.children.forEach((c, i) => walk(c, depth + 1, [...parts, { index: i }], String(i)));
        }
      }
    };
    walk(root, 0, [], rootLabel());
    // auto-expand the root and, for a small document, its first level
    if (!expanded.size) {
      expanded.add('');
      if (root.size <= 40 && (root.type === 'object' || root.type === 'array')) {
        for (const r of rows.slice(1)) if (r.depth === 1 && r.hasChildren) expanded.add(r.path);
        rebuild();
      }
    }
  }
  function rootLabel() { return root && (root.type === 'object' || root.type === 'array') ? (root.type === 'object' ? 'root {}' : 'root []') : 'root'; }
  function rebuild() { flatten(); spacer.style.height = rows.length * ROW_H + 'px'; render(); }

  function render() {
    const top = container.scrollTop;
    const h = container.clientHeight;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(rows.length, Math.ceil((top + h) / ROW_H) + 4);
    const frag = document.createDocumentFragment();
    for (let i = first; i < last; i++) {
      const r = rows[i];
      const el = document.createElement('div');
      el.className = 'tree-row' + (r.path === selectedPath ? ' selected' : '');
      el.style.top = i * ROW_H + 'px';
      el.style.paddingLeft = 8 + r.depth * 14 + 'px';
      el.setAttribute('role', 'treeitem');
      el.dataset.path = r.path;
      const toggle = document.createElement('span');
      toggle.className = 'tree-toggle' + (r.hasChildren ? '' : ' leaf');
      toggle.textContent = r.hasChildren ? (r.isOpen ? '▾' : '▸') : '';
      const key = document.createElement('span');
      key.className = 'tree-key';
      key.textContent = r.label;
      const val = document.createElement('span');
      val.className = 'tree-val t-' + r.node.type;
      val.textContent = summary(r.node);
      el.append(toggle, key, val);
      toggle.addEventListener('click', (e) => { e.stopPropagation(); toggleRow(r); });
      el.addEventListener('click', () => { selectedPath = r.path; onSelect(r.node, r.path); render(); });
      el.addEventListener('dblclick', () => toggleRow(r));
      frag.append(el);
    }
    layer.replaceChildren(frag);
  }

  function toggleRow(r) {
    if (!r.hasChildren) return;
    if (expanded.has(r.path)) expanded.delete(r.path); else expanded.add(r.path);
    rebuild();
  }

  container.addEventListener('keydown', (e) => {
    const idx = rows.findIndex((r) => r.path === selectedPath);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const ni = Math.min(rows.length - 1, Math.max(0, (idx < 0 ? 0 : idx) + (e.key === 'ArrowDown' ? 1 : -1)));
      const r = rows[ni]; if (!r) return;
      selectedPath = r.path; onSelect(r.node, r.path); ensureVisible(ni); render();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const r = rows[idx]; if (!r || !r.hasChildren) return;
      e.preventDefault();
      const want = e.key === 'ArrowRight';
      if (want !== expanded.has(r.path)) toggleRow(r);
    }
  });

  function ensureVisible(i) {
    const y = i * ROW_H;
    if (y < container.scrollTop) container.scrollTop = y;
    else if (y + ROW_H > container.scrollTop + container.clientHeight) container.scrollTop = y + ROW_H - container.clientHeight;
  }

  return {
    setRoot(r) { root = r; rebuild(); },
    select(node) {
      const parts = root ? pathOf(root, node) : null;
      selectedPath = parts ? formatPath(parts) : null;
      // expand ancestors so the row exists
      if (parts) { let acc = []; for (const p of parts) { expanded.add(formatPath(acc)); acc = [...acc, p]; } }
      rebuild();
      const i = rows.findIndex((r) => r.path === selectedPath);
      if (i >= 0) ensureVisible(i);
      render();
    },
    clear() { root = null; rows = []; expanded.clear(); selectedPath = null; spacer.style.height = '0px'; layer.replaceChildren(); },
  };
}