// json.place: parseCompact for a whole text through wasm/parse.wasm (C, see
// wasm/parse.c), ~3x faster at 50 MB, else the JS parser. The result equals
// parseCompact(text) in every field, and a syntax error throws BAIL as it does.
//
// The text goes in as UTF-8 (encodeInto); offsets come back in UTF-16 units.
// The JS parser runs instead when the module is not loaded (not built, or no
// WebAssembly), for a small text, for one with a lone surrogate (UTF-8 has no
// spelling of it, so two such keys could read as the same), or when the
// module runs out of memory. Each parse gets its own instance, dropped after:
// its memory (text, arrays) goes with it.
import { parseCompact, BAIL } from './json-compact.js';
import { strEnd, strValue } from './compact-query.js';

let mod = null;
// min: chars below which the JS parser runs (about as fast as an instance);
// runs: parses the module did (the tests set min 0 and count); steps: the
// last one's ms per step (the perf probe prints them); noInstance: parses
// whose instance could not be made (they ran in JS)
export const wasmParse = { min: 1 << 16, runs: 0, steps: null, noInstance: 0 };

// compile the module (a URL, or its bytes); false if it cannot be had
export async function loadWasm(src) {
  try {
    if (typeof src === 'string' || src instanceof URL) {
      const res = await fetch(src);
      if (!res.ok) return false;
      mod = await WebAssembly.compile(await res.arrayBuffer());
    } else mod = await WebAssembly.compile(src);
    return true;
  } catch { mod = null; return false; }
}
export const wasmLoaded = () => !!mod;

export function parseFast(text) {
  if (!mod || text.length < wasmParse.min || !(text.isWellFormed ? text.isWellFormed() : false)) return parseCompact(text);
  const got = run(text);
  return got || parseCompact(text); // (no instance, or out of memory)
}

function run(text) {
  const t = [performance.now()];
  let x;
  // (an instance reserves a large range of address space: where that is
  // short -- a 32-bit or memory-capped process -- it throws; the JS parser runs)
  try { x = new WebAssembly.Instance(mod, {}).exports; } catch { wasmParse.noInstance++; return null; }
  wasmParse.runs++;
  t.push(performance.now());
  // room for the UTF-8: 1.5 bytes a char, or 3 (the most) when that is short
  let room = text.length + (text.length >> 1), optr = x.setup(room), wrote;
  if (!optr) return null;
  wrote = new TextEncoder().encodeInto(text, new Uint8Array(x.memory.buffer, new Uint32Array(x.memory.buffer, optr, 1)[0], room));
  if (wrote.read < text.length) {
    room = 3 * text.length; optr = x.setup(room);
    if (!optr) return null;
    wrote = new TextEncoder().encodeInto(text, new Uint8Array(x.memory.buffer, new Uint32Array(x.memory.buffer, optr, 1)[0], room));
  }
  t.push(performance.now());
  const rc = x.parse(wrote.written);
  t.push(performance.now());
  if (rc === 1) throw BAIL;
  if (rc !== 0) return null;
  // The tree's arrays are views of the instance's memory, not copies (~100 ms
  // at 50 MB): the memory lives as long as the tree does, and nothing grows
  // it after the parse (which would detach them). It holds the UTF-8 copy of
  // the text too, ~1 byte a char, for as long.
  const b = x.memory.buffer; // (after the parse: the memory may have grown)
  const o = new Uint32Array(b, optr, 17);
  const len = o[11], nDups = o[15], nBig = o[16];
  const end = new Uint32Array(b, o[3], len);
  const keyStart = new Int32Array(b, o[7], len);
  const first = new Int32Array(b, o[4], len), next = new Int32Array(b, o[5], len);
  // repeated keys: those the module found, minus the listed objects', plus
  // the listed objects' (decoded keys, as the JS parser's Set), in the order
  // the JS parser raises them -- each as its member's value ends
  const big = new Set(new Uint32Array(b, o[10], nBig));
  const d = new Uint32Array(b, o[9], nDups);
  const dups = [];
  for (let i = 0; i < nDups; i += 3) {
    if (big.has(d[i + 2])) continue;
    const ks = d[i];
    dups.push([ks, text.slice(ks + 1, strEnd(text, ks) - 1), d[i + 1]]);
  }
  for (const id of big) {
    const seen = new Set();
    for (let k = first[id]; k >= 0; k = next[k]) {
      const ks = keyStart[k], key = strValue(text, ks, strEnd(text, ks));
      if (seen.has(key)) dups.push([ks, key, k]); else seen.add(key);
    }
  }
  if (nBig) dups.sort((p, q) => end[p[2]] - end[q[2]]);
  t.push(performance.now());
  const ms = (i) => Math.round(t[i + 1] - t[i]);
  wasmParse.steps = { instance: ms(0), textIn: ms(1), parse: ms(2), keys: ms(3) };
  return {
    text, len,
    type: new Uint8Array(b, o[1], len), start: new Uint32Array(b, o[2], len), end,
    first, next, count: new Uint32Array(b, o[6], len), keyStart,
    lineStarts: new Uint32Array(b, o[8], o[14]), nodes: len + o[12], depth: o[13], dups,
  };
}
