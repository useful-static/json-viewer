// json.place graph view (M3): a horizontal node-link tree rendered as SVG from
// the worker's bounded graph model. x is depth, y is a tidy leaf-order layout.
// Clicking a node selects its path. The pane scrolls for a large graph.
const X_GAP = 190, Y_GAP = 34, NODE_W = 150, NODE_H = 26, PAD = 24;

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
      const label = n.label + (n.type === 'object' ? ` {${n.size}}` : n.type === 'array' ? ` [${n.size}]` : '');
      text.textContent = label.length > 20 ? label.slice(0, 20) + '…' : label;
      g.append(rect, text);
      g.addEventListener('click', () => onSelect(n.path));
      svg.append(g);
    }
  }

  return {
    setModel,
    clear() { svg.replaceChildren(); },
  };
}