// json.place JSONPath: query/extract over a plain JS value. A practical subset
// of JSONPath — root $, child .key / ['key'], index [n], wildcard [*] / .*,
// recursive descent ..key, slice [a:b:c], and filter [?(@.k op v)]. Returns the
// matched values with their paths. Pure; Node-testable.

export function jsonPath(value, expr) {
  const tokens = tokenize(expr);
  const out = [];
  walk(value, tokens, 0, '$', out);
  return out;
}

// (a .key's characters: any but the syntax's and white space -- "$.名前")
const KEY_CHAR = /[^.[\]\s()?*@'",=<>!&|]/u;
// (a matched key in a result path, as path.js formatPath writes one)
const BARE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const step = (path, k) => path + (BARE.test(k) && k !== '$' ? '.' + k : `[${JSON.stringify(k)}]`);
const own = (v, k) => Object.hasOwn(v, k);
function tokenize(expr) {
  const s = String(expr || '').trim().replace(/^\$/, '');
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === '.') {
      if (s[i + 1] === '.') { // recursive descent
        i += 2;
        let key = '';
        while (i < s.length && KEY_CHAR.test(s[i])) key += s[i++];
        tokens.push({ t: 'recurse', key });
      } else {
        i++;
        if (s[i] === '*') { i++; tokens.push({ t: 'wildcard' }); continue; }
        let key = '';
        while (i < s.length && KEY_CHAR.test(s[i])) key += s[i++];
        if (key) tokens.push({ t: 'child', key });
      }
    } else if (s[i] === '[') {
      i++;
      if (s[i] === '*') { i++; if (s[i] === ']') i++; tokens.push({ t: 'wildcard' }); continue; }
      if (s[i] === '?') { // filter
        i++; if (s[i] === '(') i++;
        let depth = 1, f = '';
        while (i < s.length && depth > 0) {
          if (s[i] === '(') depth++;
          else if (s[i] === ')') { depth--; if (depth === 0) { i++; break; } }
          f += s[i++];
        }
        if (s[i] === ']') i++;
        tokens.push({ t: 'filter', expr: f.trim() });
        continue;
      }
      if (s[i] === "'" || s[i] === '"') {
        const q = s[i++]; let key = '';
        while (i < s.length && s[i] !== q) { if (s[i] === '\\' && i + 1 < s.length) { key += s[i + 1]; i += 2; } else key += s[i++]; }
        i++; if (s[i] === ']') i++;
        tokens.push({ t: 'child', key });
        continue;
      }
      let inner = '';
      while (i < s.length && s[i] !== ']') inner += s[i++];
      if (s[i] === ']') i++;
      if (inner.includes(':')) {
        const [a, b, c] = inner.split(':').map((x) => x.trim() === '' ? undefined : Number(x.trim()));
        tokens.push({ t: 'slice', start: a, end: b, step: c });
      } else {
        const n = Number(inner);
        tokens.push(Number.isInteger(n) ? { t: 'index', index: n } : { t: 'child', key: inner });
      }
    } else { i++; }
  }
  return tokens;
}

function walk(value, tokens, ti, path, out) {
  if (ti >= tokens.length) { out.push({ path, value }); return; }
  const tok = tokens[ti];
  if (tok.t === 'child') {
    if (value && typeof value === 'object' && !Array.isArray(value) && own(value, tok.key)) {
      walk(value[tok.key], tokens, ti + 1, step(path, tok.key), out);
    }
  } else if (tok.t === 'index') {
    if (Array.isArray(value)) {
      const idx = tok.index < 0 ? value.length + tok.index : tok.index;
      if (idx >= 0 && idx < value.length) walk(value[idx], tokens, ti + 1, path + '[' + idx + ']', out);
    }
  } else if (tok.t === 'wildcard') {
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, tokens, ti + 1, path + '[' + i + ']', out));
    else if (value && typeof value === 'object') for (const k of Object.keys(value)) walk(value[k], tokens, ti + 1, step(path, k), out);
  } else if (tok.t === 'slice') {
    if (Array.isArray(value)) {
      const len = value.length;
      const step = tok.step ?? 1;
      let start = tok.start ?? 0, end = tok.end ?? len;
      if (start < 0) start += len;
      if (end < 0) end += len;
      start = Math.max(0, start); end = Math.min(len, end);
      if (step > 0) for (let i = start; i < end; i += step) walk(value[i], tokens, ti + 1, path + '[' + i + ']', out);
    }
  } else if (tok.t === 'recurse') {
    recurse(value, tok.key, tokens, ti, path, out);
  } else if (tok.t === 'filter') {
    if (Array.isArray(value)) value.forEach((v, i) => { if (filterMatch(v, tok.expr)) walk(v, tokens, ti + 1, path + '[' + i + ']', out); });
    else if (value && typeof value === 'object') for (const k of Object.keys(value)) { if (filterMatch(value[k], tok.expr)) walk(value[k], tokens, ti + 1, step(path, k), out); }
  }
}

function recurse(value, key, tokens, ti, path, out) {
  if (value && typeof value === 'object') {
    if (!Array.isArray(value) && own(value, key)) walk(value[key], tokens, ti + 1, step(path, key), out);
    if (Array.isArray(value)) value.forEach((v, i) => recurse(v, key, tokens, ti, path + '[' + i + ']', out));
    else for (const k of Object.keys(value)) recurse(value[k], key, tokens, ti, step(path, k), out);
  }
}

// filter: @.field op literal  (== != < <= > >=), or @.field (truthy)
function filterMatch(item, expr) {
  const m = /^@\.([\w$-]+)\s*(==|!=|<=|>=|<|>)?\s*(.*)$/.exec(expr);
  if (!m) return false;
  const [, field, op, rhsRaw] = m;
  if (!item || typeof item !== 'object') return false;
  const lhs = Object.hasOwn(item, field) ? item[field] : undefined;
  if (!op) return !!lhs;
  let rhs = rhsRaw.trim();
  if ((rhs.startsWith("'") && rhs.endsWith("'")) || (rhs.startsWith('"') && rhs.endsWith('"'))) rhs = rhs.slice(1, -1);
  else if (rhs === 'true') rhs = true;
  else if (rhs === 'false') rhs = false;
  else if (rhs === 'null') rhs = null;
  else if (rhs !== '' && !isNaN(Number(rhs))) rhs = /^-?\d{16,}$/.test(rhs) && !Number.isSafeInteger(Number(rhs)) ? BigInt(rhs) : Number(rhs); // (as the values: tree-query numberOf)
  switch (op) {
    case '==': return lhs === rhs;
    case '!=': return lhs !== rhs;
    case '<': return lhs < rhs;
    case '<=': return lhs <= rhs;
    case '>': return lhs > rhs;
    case '>=': return lhs >= rhs;
    default: return false;
  }
}