// [p, s]: the lengths of the longest common prefix and suffix of a and b
// (p + s <= the shorter length, so the two never overlap). Compared in blocks
// of 64K, 4K, 256, 16 and 1 chars (equality of two slices is a memory
// compare), each finer size narrowing inside the block that differed.
export function commonEnds(a, b) {
  const n = Math.min(a.length, b.length);
  let p = 0;
  for (let k = 1 << 16; k >= 1; k >>= 4) while (p + k <= n && a.slice(p, p + k) === b.slice(p, p + k)) p += k;
  const m = n - p, ea = a.length, eb = b.length;
  let s = 0;
  for (let k = 1 << 16; k >= 1; k >>= 4) while (s + k <= m && a.slice(ea - s - k, ea - s) === b.slice(eb - s - k, eb - s)) s += k;
  return [p, s];
}
