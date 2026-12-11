// json.place formatting: pretty-print and minify from the parsed node tree.
// Numbers are emitted from their exact source literal (lossless); strings and
// keys are re-encoded with JSON.stringify. No dependencies.

export function format(root, opts = {}) {
  const minify = !!opts.minify;
  const indent = minify ? '' : ' '.repeat(opts.indent ?? 2);
  const out = [];
  walk(root, 0);
  return out.join('');

  function nl(depth) { if (!minify) out.push('\n' + indent.repeat(depth)); }
  function walk(node, depth) {
    switch (node.type) {
      case 'object': {
        if (!node.children.length) { out.push('{}'); return; }
        out.push('{');
        node.children.forEach((c, i) => {
          nl(depth + 1);
          out.push(JSON.stringify(c.key ?? '') + (minify ? ':' : ': '));
          walk(c.node, depth + 1);
          if (i < node.children.length - 1) out.push(',');
        });
        nl(depth);
        out.push('}');
        return;
      }
      case 'array': {
        if (!node.children.length) { out.push('[]'); return; }
        out.push('[');
        node.children.forEach((c, i) => {
          nl(depth + 1);
          walk(c, depth + 1);
          if (i < node.children.length - 1) out.push(',');
        });
        nl(depth);
        out.push(']');
        return;
      }
      case 'string': out.push(JSON.stringify(node.value)); return;
      case 'number': out.push(node.raw); return;
      case 'boolean': out.push(node.value ? 'true' : 'false'); return;
      case 'null': out.push('null'); return;
      default: out.push(node.raw ?? ''); return;
    }
  }
}

export const pretty = (root, indent = 2) => format(root, { indent });
export const minify = (root) => format(root, { minify: true });

// format() plus what parse() of its output would return -- the node tree with
// the new ranges, line/col, warnings and stats -- built while writing, so
// Format need not re-parse its own output (at 50 MB that re-parse was most of
// Format's time). Exactly parse(format(root)) by construction and by test
// (tests/format-parsed.test.mjs): key strings count as nodes, an object
// member's keyEnd is its value's end, and a repeated key is the one warning a
// formattable document can carry. Returns null for a tree holding an error
// node (the caller re-parses instead).
export function formatParsed(root, opts = {}) {
  const minify = !!opts.minify;
  const unit = minify ? '' : ' '.repeat(opts.indent ?? 2);
  const pads = [];
  const out = [];
  const errors = [];
  let off = 0;
  let line = 1;
  let lineStart = 0;
  let nodes = 0;
  let maxDepth = 0;
  let bad = false;
  const push = (s) => { out.push(s); off += s.length; };
  const nl = (depth) => {
    if (minify) return;
    const p = pads[depth] ?? (pads[depth] = '\n' + unit.repeat(depth));
    push(p);
    line++;
    lineStart = off - (p.length - 1);
  };
  const newRoot = walk(root, 0);
  if (bad) return null;
  const text = out.join('');
  return { text, ok: true, root: newRoot, errors, stats: { nodes, bytes: text.length, depth: maxDepth } };

  function walk(node, depth) {
    if (depth > maxDepth) maxDepth = depth;
    const start = off;
    const sl = line;
    const sc = off - lineStart + 1;
    const mk = (extra) => { nodes++; return { type: node.type, start, end: off, line: sl, col: sc, ...extra }; };
    switch (node.type) {
      case 'object': {
        if (!node.children.length) { push('{}'); return mk({ children: [], size: 0 }); }
        push('{');
        const children = [];
        const seen = new Map();
        const n = node.children.length;
        for (let i = 0; i < n; i++) {
          const c = node.children[i];
          nl(depth + 1);
          const ks = off;
          const kl = line;
          const kc = off - lineStart + 1;
          const key = c.key ?? '';
          push(JSON.stringify(key));
          nodes++; // the key's string node, counted as parse() counts it
          push(minify ? ':' : ': ');
          const value = walk(c.node, depth + 1);
          if (seen.has(key)) errors.push({ message: `duplicate key "${key}"`, line: kl, col: kc, offset: ks, severity: 'warning' });
          seen.set(key, true);
          children.push({ key, keyStart: ks, keyEnd: off, node: value });
          if (i < n - 1) push(',');
        }
        nl(depth);
        push('}');
        return mk({ children, size: children.length });
      }
      case 'array': {
        if (!node.children.length) { push('[]'); return mk({ children: [], size: 0 }); }
        push('[');
        const children = [];
        const n = node.children.length;
        for (let i = 0; i < n; i++) {
          nl(depth + 1);
          children.push(walk(node.children[i], depth + 1));
          if (i < n - 1) push(',');
        }
        nl(depth);
        push(']');
        return mk({ children, size: children.length });
      }
      case 'string': push(JSON.stringify(node.value)); return mk({ value: node.value });
      case 'number': push(node.raw); return mk({ raw: node.raw, value: Number(node.raw) });
      case 'boolean': push(node.value ? 'true' : 'false'); return mk({ value: node.value });
      case 'null': push('null'); return mk({ value: null });
      default: bad = true; push(node.raw ?? ''); return mk({});
    }
  }
}