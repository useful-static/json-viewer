// json.place paths: a dot/bracket path into the document, the deep-link and
// selection address. Accepts `a.b[0].c` and Hero-style `a.0.b`; keys that are
// not bare identifiers are bracket-quoted. No dependencies.

const BARE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// parsePath('a.b[0]["x y"]') -> [{key:'a'},{key:'b'},{index:0},{key:'x y'}]
export function parsePath(str) {
  const parts = [];
  let i = 0;
  // (the root's "$" -- "$", "$.a", "$[0]" -- not a key's: "$schema")
  const s = String(str ?? '').trim().replace(/^\$(?:\.|(?=\[)|$)/, '');
  while (i < s.length) {
    if (s[i] === '.') { i++; continue; }
    if (s[i] === '[') {
      i++;
      if (s[i] === '"' || s[i] === "'") {
        const q = s[i], at = i++;
        let key = '';
        while (i < s.length && s[i] !== q) {
          if (s[i] === '\\' && i + 1 < s.length) { key += s[i + 1]; i += 2; }
          else key += s[i++];
        }
        // (a "..." key is a JSON string, as formatPath writes it: its escapes)
        if (q === '"') { try { key = JSON.parse(s.slice(at, i + 1)); } catch { /* as read */ } }
        i++; // closing quote
        if (s[i] === ']') i++;
        parts.push({ key });
      } else {
        let num = '';
        while (i < s.length && s[i] !== ']') num += s[i++];
        if (s[i] === ']') i++;
        const n = Number(num);
        if (!Number.isInteger(n) || n < 0) throw new Error(`bad array index "${num}"`);
        parts.push({ index: n });
      }
      continue;
    }
    let key = '';
    while (i < s.length && s[i] !== '.' && s[i] !== '[') key += s[i++];
    if (key === '') continue;
    if (/^\d+$/.test(key)) parts.push({ index: Number(key) });
    else parts.push({ key });
  }
  return parts;
}

export function formatPath(parts) {
  let out = '';
  for (const p of parts) {
    if (p.index !== undefined) out += `[${p.index}]`;
    else if (BARE.test(p.key) && p.key !== '$') out += (out ? '.' : '') + p.key; // ("$" bare reads as the root)
    else out += `[${JSON.stringify(p.key)}]`;
  }
  return out;
}

// the path as shown to people, JSONPath-style: '$', '$.a.b', '$[1]', '$["x y"]'
export function jsonPath(parts) {
  const f = formatPath(parts);
  return '$' + (f === '' || f[0] === '[' ? f : '.' + f);
}

// resolvePath returns the node at the path, or null.
export function resolvePath(root, parts) {
  let node = root;
  for (const p of parts) {
    if (!node) return null;
    if (p.index !== undefined) {
      if (node.type !== 'array' || p.index >= node.children.length) return null;
      node = node.children[p.index];
    } else {
      if (node.type !== 'object') return null;
      const c = node.children.find((c) => c.key === p.key);
      if (!c) return null;
      node = c.node;
    }
  }
  return node ?? null;
}

// pathOf builds the parts from root to a target node (identity compare).
export function pathOf(root, target) {
  const parts = [];
  if (find(root, target, parts)) return parts;
  return null;
  function find(node, target, acc) {
    if (node === target) return true;
    if (node.type === 'object') {
      for (const c of node.children) {
        acc.push({ key: c.key ?? '' });
        if (find(c.node, target, acc)) return true;
        acc.pop();
      }
    } else if (node.type === 'array') {
      for (let i = 0; i < node.children.length; i++) {
        acc.push({ index: i });
        if (find(node.children[i], target, acc)) return true;
        acc.pop();
      }
    }
    return false;
  }
}

// a JSON Pointer (RFC 6901, as Ajv's instancePath gives it) -> parts, read
// against the plain value it points into: a segment is an index where the
// value there is an array, a key otherwise ("/0" in an object is key "0")
export function pointerParts(value, pointer) {
  const parts = [];
  if (!pointer) return parts;
  let cur = value;
  for (const raw of pointer.split('/').slice(1)) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(cur)) { parts.push({ index: Number(seg) }); cur = cur[Number(seg)]; }
    else { parts.push({ key: seg }); cur = cur != null && typeof cur === 'object' && Object.hasOwn(cur, seg) ? cur[seg] : undefined; }
  }
  return parts;
}

