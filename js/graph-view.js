// json.place graph view (M3): a horizontal node-link tree rendered as SVG from
// the worker's bounded graph model. x is depth, y is a tidy leaf-order layout.
// Clicking a node selects its path. The pane scrolls for a large graph.
import { cutText } from './limits.js';
const X_GAP = 190, Y_GAP = 34, NODE_W = 150, NODE_H = 26, PAD = 24;
const MAX_CHARS = 18; // 12px monospace: ~7.2px a char, in NODE_W less 8px each side (21 at 12px: 152 px in a 150 px box)

export function createGraph(container, opts = {}) {
  const onSelect = opts.onSelect || (() => {});
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'graph-svg');
  container.append(svg);

  function setModel(model) {
    const { nodes, links } = model;
    svg.replaceChildren();
    if (!nodes.length) return;
    const children = new Map();
    for (const l of links) {
      if (!children.has(l.source)) children.set(l.source, []);
      children.get(l.source).push(l.target);
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const y = new Map();
    let leaf = 0;
    const roots = nodes.filter((n) => !links.some((l) => l.target === n.id));
    const assign = (id) => {
      const kids = children.get(id) || [];
      if (!kids.length) { y.set(id, leaf++); return y.get(id); }
      const ys = kids.map(assign);
      const avg = (Math.min(...ys) + Math.max(...ys)) / 2;
      y.set(id, avg);
      return avg;
    };
    roots.forEach((r) => assign(r.id));
    const maxDepth = Math.max(...nodes.map((n) => n.depth));
    const width = PAD * 2 + (maxDepth + 1) * X_GAP;
    const height = PAD * 2 + Math.max(1, leaf) * Y_GAP;
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const pos = (n) => ({ x: PAD + n.depth * X_GAP, y: PAD + (y.get(n.id) ?? 0) * Y_GAP });
    // links first (under nodes)
    for (const l of links) {
      const s = pos(byId.get(l.source)), t = pos(byId.get(l.target));
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const x1 = s.x + NODE_W, y1 = s.y + NODE_H / 2, x2 = t.x, y2 = t.y + NODE_H / 2;
      const mx = (x1 + x2) / 2;
      path.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
      path.setAttribute('class', 'graph-link');
      svg.append(path);
    }
    for (const n of nodes) {
      const { x, y: yy } = pos(n);
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'graph-node t-' + n.type);
      g.setAttribute('transform', `translate(${x},${yy})`);
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('width', NODE_W); rect.setAttribute('height', NODE_H); rect.setAttribute('rx', 5);
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', 8); text.setAttribute('y', 17);
      // a container: its label and size; a scalar: its label, then its value
      // in the value's colour -- MAX_CHARS fit the box, the rest is an ellipsis
      const label = n.label + (n.type === 'object' ? ` {${n.size}}` : n.type === 'array' ? ` [${n.size}]` : '');
      const cut = (s, max) => (s.length > max ? cutText(s, Math.max(0, max - 1)) + '…' : s);
      const head = cut(label, MAX_CHARS);
      const k = document.createElementNS('http://www.w3.org/2000/svg', 'tspan'); k.setAttribute('class', 'graph-key'); k.textContent = head; text.append(k); // (a span of its own: isolated from the value)
      if (n.preview !== undefined && head.length < MAX_CHARS - 2) {
        const v = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
        v.setAttribute('class', 'graph-val');
        v.textContent = ' ' + cut(n.type === 'string' ? JSON.stringify(n.preview) : n.preview, MAX_CHARS - head.length - 1);
        text.append(v);
      }
      const tip = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      tip.textContent = n.preview !== undefined ? `${n.label}: ${n.preview}` : label;
      g.append(rect, text, tip);
      g.addEventListener('click', () => onSelect(n.parts));
      // (by keyboard too: one Tab stop for the graph -- every node was one,
      // 200 for a large graph -- and the arrows move between nodes; Enter
      // or Space selects one)
      g.setAttribute('tabindex', svg.querySelector('[tabindex="0"]') ? '-1' : '0'); g.setAttribute('role', 'button'); g.setAttribute('aria-label', tip.textContent);
      g.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n.parts); return; }
        const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : e.key === 'Home' ? -Infinity : e.key === 'End' ? Infinity : 0;
        if (!step) return;
        e.preventDefault();
        const all = [...svg.querySelectorAll('g[role="button"]')], i = all.indexOf(g);
        const to = all[step === -Infinity ? 0 : step === Infinity ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + step))];
        if (!to || to === g) return;
        g.setAttribute('tabindex', '-1'); to.setAttribute('tabindex', '0'); to.focus();
      });
      svg.append(g);
    }
  }

  return {
    setModel,
    clear() { svg.replaceChildren(); },
  };
}