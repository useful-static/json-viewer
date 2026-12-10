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