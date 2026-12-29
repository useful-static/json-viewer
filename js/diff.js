// json.place structural diff: compare two plain JS values and list the changes
// (added / removed / changed) with their paths. Objects diff by key, arrays by
// item (aligned: an insertion is one change). Bounded by a change cap so a large diff stays responsive. Pure.
// A change: { kind, path (path.js jsonPath), parts, old?, new? }.
import { jsonPath } from './path.js';
import { cutText } from './limits.js';
import { Decimal, numCompare } from './tree-query.js';

const CAP = 5000;
const PREVIEW = 60;

// (past cap: the first cap, and out.truncated -- there are more)
export function diff(a, b, cap = CAP) {
  const out = [];
  costAligned = new Map(); eqKnown = new Map(); eqSteps = 0; gapLeft = GAP_WORK; costLeft = COST_WORK;
  try { walk(a, b, [], out, cap + 1); } finally { costAligned = null; eqKnown = null; }
  if (out.length > cap) { const pos = out.positional; out.length = cap; out.truncated = true; if (pos) out.positional = true; }
  return out;
}

function shortInt(v) {
  const t = String(v), neg = t[0] === '-', d = neg ? t.slice(1) : t, m = /^(\d*?[1-9])(0{6,})$/.exec(d);
  if (t.length <= 21 || !m) return t;
  return (neg ? '-' : '') + d[0] + (m[1].length > 1 ? '.' + m[1].slice(1) : '') + 'e' + (d.length - 1);
}
// (a decimal in plain form while its exponent is small: 0.10000000000000001,
// not 1.0000000000000001e-1 -- the other side read 0.1)
function plainDecimal(v) {
  const { digits: d, e } = v;
  if (typeof e !== 'number' || e > 0 || e < -(d.length + 6)) return String(v);
  const n = d.length + e; // digits before the point
  const body = e === 0 ? d : n > 0 ? d.slice(0, n) + '.' + d.slice(n) : '0.' + '0'.repeat(-n) + d;
  return (v.neg ? '-' : '') + body;
}
// (a Number of 1e21 or more written out, as an integer is in a document:
// 10^29 beside 10^29 + 1 read "1e+29"; past 21 digits of zeros, shortInt's form)
// (a Number's integer as the digits it is written with -- its shortest form, 1e23 as 1 and 23 zeros: BigInt(1e23)
// wrote the double's own 99999999999999991611392, digits not in the document)
function numDigits(n) {
  const m = /^(-?)(\d)(?:\.(\d+))?e\+(\d+)$/.exec(String(n));
  if (!m) return String(n);
  const digits = m[2] + (m[3] || '');
  return m[1] + digits + '0'.repeat(+m[4] - digits.length + 1);
}
function plainNumber(n) {
  const m = /^(-?)(\d)(?:\.(\d+))?e\+(\d+)$/.exec(String(n));
  if (!m) return JSON.stringify(n);
  const digits = m[2] + (m[3] || ''), e = +m[4];
  return shortInt((m[1] ? '-' : '') + digits + '0'.repeat(e - digits.length + 1));
}
// a value as one short line: a container by its size and its first members, a
// scalar as JSON (capped) -- {id: 2} moved read "{1}" both sides, the move unseen
export function diffPreview(v, inner = false) {
  const k = kind(v);
  if (k === 'array' || k === 'object') {
    const keys = k === 'array' ? null : Object.keys(v), n = k === 'array' ? v.length : keys.length;
    const head = k === 'array' ? `[${n}]` : `{${n}}`;
    if (inner || !n) return head;
    let s = head;
    for (let i = 0; i < Math.min(n, 8) && s.length < PREVIEW; i++) {
      const key = k === 'array' ? null : keys[i];
      s += (i ? ', ' : ' ') + (key == null ? '' : (/^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key)) + ': ') + diffPreview(k === 'array' ? v[i] : v[key], true);
    }
    if (n > 8 && s.length < PREVIEW) s += ', …';
    return s.length > PREVIEW ? cutText(s, PREVIEW - 1) + '…' : s;
  }
  // (an integer of many trailing zeros -- 1e400 read exactly -- in its short
  // form, the same value: 401 digits filled the line)
  const s = k === 'bigint' ? shortInt(v) : k === 'decimal' ? plainDecimal(v) : Object.is(v, -0) ? '-0' : typeof v === 'number' ? plainNumber(v) : JSON.stringify(v); // (-0 as written: "0 → 1")
  return s.length > PREVIEW ? cutText(s, PREVIEW - 1) + '…' : s;
}

// a changed value's two previews: when cut alike -- a 100-digit number, a long
// string, changed past the cut -- each shown around its first difference
// (both sides read the same, the change not seen)
export function diffPreviewPair(a, b) {
  const pa = diffPreview(a), pb = diffPreview(b);
  // (or both cut, one the other's start: cut at different places -- a mark
  // kept whole on one side -- the difference past both cuts, not seen)
  const cutAlike = pa.endsWith('…') && pb.endsWith('…') && (pa.slice(0, -1).startsWith(pb.slice(0, -1)) || pb.slice(0, -1).startsWith(pa.slice(0, -1)));
  // (two integers, one cut: both written out and shown at the first difference -- 10…0001 against 1e1000 read
  // "1000000…→ 1e1000", the changed last digit cut off, two notations)
  const intK = (v) => kind(v) === 'bigint' || (typeof v === 'number' && Number.isInteger(v)) || (kind(v) === 'decimal' && typeof v.e === 'number' && v.e >= 0 && v.e < 1e5);
  const ints = intK(a) && intK(b) && (pa.endsWith('…') || pb.endsWith('…'));
  if (pa !== pb && !cutAlike && !ints) return [pa, pb];
  const full = (v) => { const k = kind(v); return k === 'bigint' ? String(v) : k === 'decimal' ? (ints ? (v.neg ? '-' : '') + v.digits + '0'.repeat(v.e) : plainDecimal(v)) : ints && typeof v === 'number' ? numDigits(v) : JSON.stringify(v); }; // (two integers: in digits both, 1e1000 too) // (as diffPreview writes it: an exponent form not in the document)
  // (two strings: compared as written, not as their JSON -- a window opened
  // inside an escape, "00" shown that is not in the string)
  if (typeof a === 'string' && typeof b === 'string') {
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let from = Math.max(0, i - 20);
    while (from > 0 && i - from < 32 && (/\p{M}/u.test(a[from]) || (a.charCodeAt(from) >= 0xdc00 && a.charCodeAt(from) < 0xe000) || a.charCodeAt(from) === 0x200d || a.charCodeAt(from - 1) === 0x200d)) from--; // (not inside a character)
    const win = (s) => { const t = JSON.stringify(s.slice(from)).slice(1); return (from ? '…' : '"') + (t.length > PREVIEW - 2 ? cutText(t, PREVIEW - 2) + '…' : t); };
    return [win(a), win(b)];
  }
  const fa = full(a), fb = full(b);
  if (typeof fa !== 'string' || typeof fb !== 'string' || fa === fb) return [pa, pb];
  if (ints && !cutAlike && pa !== pb && fa.length !== fb.length) return [pa, pb]; // (of other sizes: 1e23 against a 72-digit one, two windows of zeros said less than "1e23 → 1000…")
  let i = 0; while (i < fa.length && i < fb.length && fa[i] === fb[i]) i++;
  let from = Math.max(0, i - 20);
  if (from && fa.charCodeAt(from) >= 0xdc00 && fa.charCodeAt(from) < 0xe000) from--; // (not inside a surrogate pair)
  const win = (s) => { let t = s.slice(from); t = t.length > PREVIEW - 2 ? cutText(t, PREVIEW - 2) + '…' : t; return (from ? (ints && s[0] === '-' ? '-…' : '…') : '') + t; }; // (the sign kept: -1e400 against -10…01 read as two positive numbers)
  return [win(fa), win(fb)];
}

// (one pass: a container is walked, not first compared whole -- that was
// once per level, depth x size; the path is one stack, copied into a change)
// (a pair's cost: its arrays aligned, and theirs by position -- aligned all the way, every level weighed its own pairs
// again: nested arrays 10 deep took 60 s where 0.15; by position from the first, an inner array with one item put in
// at its start cost all of its items, and ['U',A] against ['V','U',[0,...A]] said 304 changes for 3)
let flat = 0;
// (alignments made inside a cost walk, by the pair: one there depends on its two arrays alone --
// its own pairs weighed by position, a level further in -- and the next level's walk asks again)
let costAligned = null;
function alignKept(a, b, out) {
  let m = costAligned.get(a); if (!m) costAligned.set(a, m = new Map());
  let r = m.get(b); if (!r) { const o = []; r = { pairs: align(a, b, o), pos: !!o.positional }; m.set(b, r); }
  if (r.pos) out.positional = true;
  return r.pairs;
}
const byPosition = (n, m) => { const r = []; for (let k = 0; k < Math.max(n, m); k++) r.push(k < n && k < m ? [k, k] : k < n ? [k, -1] : [-1, k]); return r; };
function walk(a, b, parts, out, cap) {
  if (out.length >= cap) return;
  const ta = kind(a), tb = kind(b);
  if (ta === 'object' && tb === 'object') {
    for (const k of Object.keys(a)) {
      parts.push({ key: k });
      if (!Object.hasOwn(b, k)) push(out, flat ? 0 : { parts: parts.slice(), kind: 'removed', old: a[k] }, cap);
      else walk(a[k], b[k], parts, out, cap);
      parts.pop();
      if (out.length >= cap) return;
    }
    for (const k of Object.keys(b)) {
      if (Object.hasOwn(a, k)) continue;
      parts.push({ key: k });
      push(out, flat ? 0 : { parts: parts.slice(), kind: 'added', new: b[k] }, cap);
      parts.pop();
      if (out.length >= cap) return;
    }
  } else if (ta === 'array' && tb === 'array') {
    // (aligned by their items: one put in at the start of 1,000 was 1,001
    // changes, every item after it "changed". Between two matched items the
    // rest pair up by position -- a changed item walked into, its own change
    // said -- and the extra ones are added or removed)
    // (in a cost walk, an alignment kept for the diff: each level's walk aligned every array
    // under it again -- two-item arrays 400 deep, 14.7 s; by position below the first level
    // instead, a front insert two levels down cost all its items: 52 changes for 2)
    for (const [i, j] of flat > 1 ? byPosition(a.length, b.length) : flat === 1 && costAligned ? alignKept(a, b, out) : align(a, b, out)) {
      if (j < 0) { parts.push({ index: i }); push(out, flat ? 0 : { parts: parts.slice(), kind: 'removed', old: a[i] }, cap); }
      else if (i < 0) { parts.push({ index: j }); push(out, flat ? 0 : { parts: parts.slice(), kind: 'added', new: b[j] }, cap); }
      else { parts.push({ index: i }); walk(a[i], b[j], parts, out, cap); }
      parts.pop();
      if (out.length >= cap) return;
    }
  } else if (!deepEqual(a, b)) {
    push(out, flat ? 0 : { parts: parts.slice(), kind: 'changed', old: a, new: b }, cap);
  }
}

// the item pairs of two arrays not equal: [i, j] compared, [i, -1] removed,
// [-1, j] added. The equal start and end are skipped; the middle aligned by
// Myers' shortest edit on the items' canonical forms, bounded -- past
// ALIGN_WORK steps, by position, as before (out.positional said so)
const ALIGN_WORK = 3e7;
function align(a, b, out) {
  let s = 0, ea = a.length, eb = b.length;
  while (s < ea && s < eb && deepEqual(a[s], b[s])) s++;
  while (ea > s && eb > s && deepEqual(a[ea - 1], b[eb - 1])) { ea--; eb--; }
  const pairs = [];
  const n = ea - s, m = eb - s;
  let script = null, n0 = false; const how = {}; // (how: said of the pairing, byIds)
  // (as long, and only a few items unalike by position: those are the changes -- no alignment,
  // whose canonical forms of every item doubled the time of a 50 MB diff of 5 changes)
  // (and few by position against their number: 100 changed of 50 MB took 10x as long aligned, to the same answer)
  // (but not where an unalike item equals its neighbour on the other side: a shift
  // among repeated values -- nulls, runs of booleans -- unalike only at the runs' ends,
  // 999 "changed" for one put in and one taken out)
  if (n === m && n > 1000) {
    const few = Math.max(16, n >> 6); let u = 0, shift = false;
    for (let k = 0; k < n && u <= few && !shift; k++) if (!deepEqual(a[s + k], b[s + k])) { u++; if (k > 0 && k + 1 < n && ((deepEqual(b[s + k], a[s + k - 1]) && runs(a, s + k, b, s + k + 1)) || (deepEqual(a[s + k], b[s + k - 1]) && runs(b, s + k, a, s + k + 1)))) shift = true; } // (both ways: an item changed in place among repeated ones equals a neighbour one way only)
    if (u <= few && !shift) n0 = true;
  }
  // (more items put in or taken out than MAX_D: no alignment could finish -- said by position at once)
  if (n && m && Math.abs(n - m) > MAX_D) n0 = 'far';
  if (n && m && (n !== m || n > 1) && !n0) {
    // (each item's form made when the alignment first reaches it: one that gives
    // up early -- every item changed -- made the forms of all 50 MB first, 3.6 s)
    const ha = formsOf(a), hb = formsOf(b);
    const A = (i) => ha[s + i] ??= canon(a[s + i]), B = (j) => hb[s + j] ??= canon(b[s + j]);
    script = myers(n, m, (x, y) => A(x) === B(y));
    let fell = false;
    if (!script) { script = patience(n, m, A, B); fell = true; }
    if (script && fewerByPosition(script, n, m, A, B, a, b, s, !fell)) script = null;
    if (!script && fell) how.pos = true; // (the fallback no better: said by position, as before)
  }
  // (far apart in length: anchored too, while small enough -- every item's form made: 300,000 took 1.4 s and
  // 218 MB where by position answered at once; past it, by position, said)
  if (n0 === 'far') {
    const ha = new Array(n), hb = new Array(m), A = (i) => ha[i] ??= canon(a[s + i]), B = (j) => hb[j] ??= canon(b[s + j]);
    script = n + m <= FAR_MAX ? patience(n, m, A, B) : null;
    if (script && fewerByPosition(script, n, m, A, B, a, b, s, false)) script = null;
    if (!script) how.pos = true;
  }
  if (!script) { // (by position, or by the rows' ids: not said as by position then)
    const own = {};
    for (const [i, j] of gapPairs(a, s, n, b, s, m, own)) pairs.push([i < 0 ? -1 : s + i, j < 0 ? -1 : s + j]);
    if (own.pos || (how.pos && !own.ids)) out.positional = true;
    return pairs;
  }
  // (script: the matched [x, y] pairs, in order; between two, the gap's items paired by position, or by likeness where that says less)
  let x0 = 0, y0 = 0;
  for (const [x1, y1] of [...script, [n, m]]) {
    for (const [i, j] of gapPairs(a, s + x0, x1 - x0, b, s + y0, y1 - y0, how)) pairs.push([i < 0 ? -1 : s + x0 + i, j < 0 ? -1 : s + y0 + j]);
    x0 = x1 + 1; y0 = y1 + 1;
  }
  if (how.pos) out.positional = true;
  return pairs;
}
// (a gap's items, none equal: by position, one taken out of three changed ones paired each with its neighbour --
// 241 changes where the edits made 10. The cheapest pairing in order, a pair at the changes the list would say
// for it, an item left alone at 1 and a quarter of its values -- an item of many values changed in a few is a
// change, not one out and one in; taken only where the list is then shorter. Bounded: GAP_CELLS pairs a gap,
// GAP_WORK values walked in a diff -- the lists inside are aligned for each pair, up to their lengths multiplied: 64 lists of
// 200 numbers each, 7 s, so that is counted too; past them, and in a pair's cost, by position)
// (its lists' forms, made once for the gap: made again for each pair, 64 lists with a text of 100 KB took 4.3 s for 0.2,
// 40 with an integer of 100,000 digits 45 s)
let gapForms = null;
const formsOf = (list) => { if (!gapForms) return []; let f = gapForms.get(list); if (!f) gapForms.set(list, f = []); return f; };
const GAP_CELLS = 4096, GAP_WORK = 2e6;
let gapLeft = 0, squares = 0; // (squares: the lengths of the lists seen by leaves(), each by itself)
const leaves = (v) => { let n = 0; const st = [v]; while (st.length) { const x = st.pop(), k = kind(x); if (k === 'array' || k === 'object') { n++; if (k === 'array') squares += x.length * x.length; for (const y of k === 'array' ? x : Object.values(x)) st.push(y); } else n++; if (n > GAP_WORK) break; } return n; };
// (a gap's rows by their id -- "id", or the first member or item -- and where: -1, found twice)
function idsOnce(list, from, n) {
  const m = new Map();
  for (let i = 0; i < n; i++) { const v = list[from + i]; if (kind(v) !== 'object' && (kind(v) !== 'array' || !v.length)) continue; const k = kind(v) === 'array' ? 0 : Object.hasOwn(v, 'id') ? 'id' : Object.keys(v)[0], x = k === undefined ? null : v[k]; if (typeof x !== 'string' && typeof x !== 'number') continue; const id = JSON.stringify([k, x]); m.set(id, m.has(id) ? -1 : i); }
  return m;
}
// (past the bounds: by the rows' ids, those in the same order on both sides -- 100 rows each with a new time and one more at
// the front were 600 changes, every row "changed" into its neighbour, and "aligned by their items" said over them. Only where
// they are half of the shorter side or more: a chance likeness of first items is not an id. how.ids: aligned so;
// how.pos: by position after all, whether the rows are in step not known)
// (the same id at every place, half of them or more found once: in step, no maps of ids made -- 5 changes in 40,000 rows took 2.5x the time)
function inStep(a, x0, b, y0, n) {
  const seen = new Set(), more = new Set(); let k0;
  for (let i = 0; i < n; i++) {
    const v = a[x0 + i], w = b[y0 + i], t = kind(v); if (t !== kind(w) || (t !== 'object' && (t !== 'array' || !v.length || !w.length))) return false;
    const keyOf = (o) => (t === 'array' ? 0 : Object.hasOwn(o, 'id') ? 'id' : Object.keys(o)[0]), k = keyOf(v); if (i === 0) k0 = k;
    const x = k === undefined ? null : v[k]; if (k !== k0 || k !== keyOf(w) || x !== w[k] || (typeof x !== 'string' && !Number.isFinite(x))) return false;
    if (seen.has(x)) more.add(x); else seen.add(x);
  }
  return (seen.size - more.size) * 2 >= n;
}
function byIds(a, x0, gx, b, y0, gy, how, plain) {
  if (gx === gy && inStep(a, x0, b, y0, gx)) { how.ids = true; return plain; }
  const ib = idsOnce(b, y0, gy), an = [];
  for (const [id, i] of idsOnce(a, x0, gx)) { const j = ib.get(id); if (i >= 0 && j >= 0) an.push([i, j]); }
  const run = inOrder(an);
  if (run.length * 2 < Math.min(gx, gy)) {
    const held = (l, from, n) => { for (let i = from; i < from + n; i++) if (l[i] !== null && typeof l[i] === 'object') return true; return false; };
    // (as many on both sides, but their ids in another order -- the rows sorted the other way: not in step, and "aligned by their items" stood over 1,346 changes of 300)
    if ((gx !== gy || an.length * 2 >= gx) && held(a, x0, gx) && held(b, y0, gy)) how.pos = true; // (scalars alone: by position is the fewest)
    return plain;
  }
  how.ids = true;
  if (run.every(([i, j]) => i === j)) return plain;
  const like = [], sub = {}; let i0 = 0, j0 = 0;
  for (const [i, j] of [...run, [gx, gy]]) {
    for (const [p, q] of gapPairs(a, x0 + i0, i - i0, b, y0 + j0, j - j0, sub)) like.push([p < 0 ? -1 : i0 + p, q < 0 ? -1 : j0 + q]);
    if (i < gx) like.push([i, j]);
    i0 = i + 1; j0 = j + 1;
  }
  // (taken only where the list is then shorter, as below: rows numbered from 1 where they were from 0, or each dated a day on, and
  // nothing else changed, were each compared with their neighbour -- 1,040 changes for 300. Counted until it is the longer)
  // (the rows' own lists aligned for the first SAID_WORK steps of each count, then by position: 5,000 rows of 40 objects each took 5x the time)
  const said = (l, most) => { let n = 0; const until = Math.max(0, costLeft - SAID_WORK); for (const [p, q] of l) { if (p < 0 || q < 0) n++; else { const o = [], d = costLeft > until ? 1 : 2; flat += d; try { walk(a[x0 + p], b[y0 + q], [], o, 1e5); } finally { flat -= d; } n += o.length; } if (n > most) break; } return n; };
  const most = said(like, Infinity);
  if (said(plain, most) <= most) return plain;
  if (sub.pos) how.pos = true;
  return like;
}
function gapPairs(a, x0, gx, b, y0, gy, how) {
  const plain = byPosition(gx, gy);
  if (flat || !gx || !gy || gx * gy < 2) return plain;
  if (gx * gy > GAP_CELLS) return byIds(a, x0, gx, b, y0, gy, how, plain);
  const la = [], lb = []; let sa = 0, sb = 0; squares = 0;
  for (let i = 0; i < gx; i++) { la.push(leaves(a[x0 + i])); sa += la[i]; }
  const qa = squares; squares = 0;
  for (let j = 0; j < gy; j++) { lb.push(leaves(b[y0 + j])); sb += lb[j]; }
  const work = gx * sb + gy * sa + (gx * squares + gy * qa) / 20;
  if (sa === gx && sb === gy) return plain; // (scalars alone: by position is the fewest)
  if (work > gapLeft) return byIds(a, x0, gx, b, y0, gy, how, plain);
  gapLeft -= work;
  const w = gy + 1, C = new Float64Array(gx * gy), D = new Float64Array((gx + 1) * w), skip = (n) => 1 + n / 4;
  flat++; gapForms = new Map();
  try { for (let i = 0; i < gx; i++) for (let j = 0; j < gy; j++) { const o = []; walk(a[x0 + i], b[y0 + j], [], o, 1e5); C[i * gy + j] = o.length; } } finally { flat--; gapForms = null; }
  // (a row of the same id, found once on each side, is never dearer than one out and one in: rows of 8 measures, all new, were
  // 2 rows removed and 2 added where each is changed in place. P: a pair's weight for the pairing, C: what the list says of it)
  const P = C.slice(), ia = idsOnce(a, x0, gx), ib = idsOnce(b, y0, gy);
  for (const [id, i] of ia) { const j = ib.get(id); if (i >= 0 && j >= 0) P[i * gy + j] = Math.min(P[i * gy + j], skip(la[i]) + skip(lb[j]) - 0.5); }
  for (let i = gx; i >= 0; i--) for (let j = gy; j >= 0; j--) {
    if (i === gx && j === gy) continue;
    D[i * w + j] = Math.min(i < gx && j < gy ? P[i * gy + j] + D[(i + 1) * w + j + 1] : Infinity, i < gx ? skip(la[i]) + D[(i + 1) * w + j] : Infinity, j < gy ? skip(lb[j]) + D[i * w + j + 1] : Infinity);
  }
  const like = []; let i = 0, j = 0;
  while (i < gx || j < gy) {
    const d = D[i * w + j];
    if (i < gx && j < gy && d === P[i * gy + j] + D[(i + 1) * w + j + 1]) like.push([i++, j++]);
    else if (i < gx && d === skip(la[i]) + D[(i + 1) * w + j]) like.push([i++, -1]);
    else like.push([-1, j++]);
  }
  // (as many on both sides and none moved: each changed in place, however much of it -- but a row whose "id" gave way to
  // another one is one out and one in: {"id":5,…} replaced by {"id":78,…} was its id and every value "changed")
  const ids = (m) => { const l = []; for (const [id, k] of m) if (k >= 0 && id.startsWith('["id",')) l[k] = String(JSON.parse(id)[1]); return l; }, na = ids(ia), nb = ids(ib);
  if (gx === gy && like.every(([p, q]) => (q < 0 ? na[p] === undefined || nb[p] === undefined || na[p] === nb[p] : p < 0 || p === q))) return plain;
  const said = (l) => l.reduce((n, [p, q]) => n + (p < 0 || q < 0 ? 1 : C[p * gy + q]), 0);
  return said(like) < said(plain) ? like : plain;
}
// (a value's form as deepEqual sees it: an object's keys sorted, a number by its value)
// (x from i equals y from j for 8 items: a shift goes on; a coincidence among
// few values -- ints 0..3, one changed in place -- seldom does, and sent 2,000
// in-place changes to alignment at 600% of the time)
function runs(x, i, y, j) { for (let q = 0; q < 8; q++) { if (i + q >= x.length || j + q >= y.length) return q > 0; if (!deepEqual(x[i + q], y[j + q])) return false; } return true; }
function canon(v) {
  const k = kind(v);
  if (k === 'array') return '[' + v.map(canon).join(',') + ']';
  if (k === 'object') return '{' + Object.keys(v).sort().map((x) => JSON.stringify(x) + ':' + canon(v[x])).join(',') + '}';
  // (the exponent of its first digit; a BigInt one -- 1e99999999999999999999 -- added to as one: "Cannot mix BigInt")
  if (k === 'decimal') { const d = v.digits.replace(/0+$/, '') || '0'; return 'D' + (v.neg ? '-' : '') + d + 'e' + (d === '0' ? 0 : typeof v.e === 'bigint' ? v.e + BigInt(v.digits.length) : v.e + v.digits.length); }
  if (k === 'bigint') return 'B' + String(v);
  if (k === 'number') return Object.is(v, -0) ? 'N0' : 'N' + String(v);
  return k[0] + JSON.stringify(v);
}
// (of pairs [i, j], i rising: the longest run whose j rise too -- tails and links, n log n)
function inOrder(an) {
  const tails = [], prev = new Int32Array(an.length);
  for (let k = 0; k < an.length; k++) {
    let lo = 0, hi = tails.length; const j = an[k][1];
    while (lo < hi) { const mid = (lo + hi) >> 1; if (an[tails[mid]][1] < j) lo = mid + 1; else hi = mid; }
    prev[k] = lo ? tails[lo - 1] : -1; tails[lo] = k;
  }
  const run = []; for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = prev[k]) run.push(an[k]);
  return run.reverse();
}
// (past Myers' bounds -- 1,500 taken out and 1,500 changed among 300,000: every item after the first taken out
// was "changed", by position -- anchored: the items found once on each side, the longest run of them in
// order (patience), each anchor's equal neighbours added; between two, by position. Not the shortest
// edit, but aligned. null: no anchor -- repeated values only)
function patience(n, m, A, B) {
  const ca = new Map(), cb = new Map();
  // (bounded by the forms' size: 300,000 objects of 50 members each made 1 GB of forms and took 20 s -- by position then, said)
  let size = 0;
  for (let i = 0; i < n; i++) { const f = A(i), e = ca.get(f); ca.set(f, e === undefined ? i : -1); if ((size += f.length) > PATIENCE_CHARS) return null; }
  for (let j = 0; j < m; j++) { const f = B(j), e = cb.get(f); cb.set(f, e === undefined ? j : -1); if ((size += f.length) > PATIENCE_CHARS) return null; }
  const an = [];
  for (let i = 0; i < n; i++) { const ia = ca.get(A(i)); if (ia !== i) continue; const j = cb.get(A(i)); if (j !== undefined && j >= 0) an.push([i, j]); }
  if (!an.length) return null;
  const lis = inOrder(an);
  // (equal neighbours after and before each anchor, up to the next one's)
  const script = []; let px = -1, py = -1;
  for (let q = 0; q <= lis.length; q++) {
    const [nx, ny] = q < lis.length ? lis[q] : [n, m];
    let x = px + 1, y = py + 1;
    while (x < nx && y < ny && A(x) === B(y)) { script.push([x, y]); x++; y++; }
    const tail = []; let x2 = nx - 1, y2 = ny - 1;
    while (x2 >= x && y2 >= y && A(x2) === B(y2)) { tail.push([x2, y2]); x2--; y2--; }
    for (let r = tail.length - 1; r >= 0; r--) script.push(tail[r]);
    if (q < lis.length) script.push([nx, ny]);
    px = nx; py = ny;
  }
  return script;
}
// (whichever says fewer changes: [1,2,3] against [3,2,1] aligned is 2 removed and 2 added; by position, 2 changed;
// an anchored one can be worse than by position -- 15,000 against 5,001)
// (counted as the list will say them: two objects paired, a change for each member unalike -- by items, 45,009
// changes by position won over 27,000 aligned, objects of 10 members each one changed)
// (tie: by position for Myers' own, as before; a fallback's kept -- the same count, and "too unalike" was untrue)
function fewerByPosition(script, n, m, A, B, a, b, s, tie = true) {
  // (a pair: as many changes as the list says for it, by the walk itself -- counted by member, a nested one
  // was 1 where the list said its 6 leaves)
  // (to 100,000 a pair: capped at 256 both ways, the dearer pairing won -- 2,001 where 1,002)
  // (its arrays aligned for the first 4,000,000 characters of forms, then by position: 300 arrays of 20,000 numbers, each
  // aligned in every pair weighed, took 157 s)
  let budget = 4e6;
  const cost = (i, j) => { const sz = A(i).length + B(j).length, d = budget >= sz ? 1 : 2; if (d === 1) budget -= sz; const o = []; flat += d; try { walk(a[s + i], b[s + j], [], o, 1e5); } finally { flat -= d; } return Math.max(1, o.length); };
  let al = 0, x0 = 0, y0 = 0;
  for (const [x1, y1] of [...script, [n, m]]) { const gx = x1 - x0, gy = y1 - y0; for (let q = 0; q < Math.min(gx, gy); q++) if (A(x0 + q) !== B(y0 + q)) al += cost(x0 + q, y0 + q); al += Math.abs(gx - gy); x0 = x1 + 1; y0 = y1 + 1; }
  // (by position counted only until it loses: 300,000 objects of 50 members, every pair walked, took 13 s)
  let pos = Math.abs(n - m); budget = 4e6; // (each count its own: the aligned one's spent, by position went unaligned)
  for (let k = 0; k < Math.min(n, m) && pos <= al; k++) if (A(k) !== B(k)) pos += cost(k, k);
  return tie ? pos <= al : pos < al;
}
const PATIENCE_CHARS = 1e8; // (100,000 objects of 50 members, aligned in 5 s, went by position at 6e7)
const FAR_MAX = 1e6; // (300,000 against 304,500 aligned: 4,502 changes in 1.1 s, by position 71,167)
// Myers' O((N+M)D) shortest edit: the matched index pairs, or null past
// ALIGN_WORK steps or MAX_D edits (its trace is D^2 numbers)
const MAX_D = 4000;
const COST_WORK = 6e7, SAID_WORK = 2e6; let costLeft = 0;
function myers(N, M, eq) {
  const MAX = N + M, off = MAX + 1;
  const v = new Int32Array(2 * MAX + 3);
  const trace = [];
  let work = 0;
  // (in a pair's cost, a thirtieth: arrays of 20,000 shared nothing, each weighed pair ran to the whole -- and COST_WORK for all
  // of a diff's together, a little each past it: 1,000 lists of 1,000 numbers, each number other, took 17 s for 2 MB)
  const most = flat ? Math.max(1e4, Math.min(ALIGN_WORK / 30, costLeft)) : ALIGN_WORK;
  for (let d = 0; d <= MAX; d++) {
    if (d > MAX_D || work > most) { if (flat) costLeft -= work; return null; }
    trace.push(v.slice(off - d - 1, off + d + 2)); // (v before round d, k = -d-1 .. d+1)
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let y = x - k;
      const x0 = x;
      while (x < N && y < M && eq(x, y)) { x++; y++; }
      work += 1 + x - x0; // (the steps taken: a diagonal first reached counted all of x, and 30 inserts in 3,000,000 gave up)
      v[off + k] = x;
      if (x >= N && y >= M) { if (flat) costLeft -= work; return back(trace, d, N, M); }
    }
  }
  return null;
}
function back(trace, D, N, M) {
  const pairs = [];
  let x = N, y = M;
  for (let d = D; d > 0; d--) {
    const t = trace[d], at = (k) => t[k + d + 1];
    const k = x - y;
    const pk = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const px = at(pk), py = px - pk;
    while (x > px && y > py) { pairs.push([x - 1, y - 1]); x--; y--; } // (the snake after the step: matched)
    x = px; y = py;
  }
  while (x > 0 && y > 0) { pairs.push([x - 1, y - 1]); x--; y--; }
  return pairs.reverse();
}

// (in a pair's cost only counted: each change made, its path copied and written, was most of 18 s)
function push(out, change, cap) { if (out.length < cap) { if (change) change.path = jsonPath(change.parts); out.push(change); } }

function kind(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (v instanceof Decimal) return 'decimal'; // (tree-query numberOf: past what a Number or BigInt holds)
  return typeof v;
}

// (a large pair's answer kept for the run: each array level asked it of all under it again -- 1,000,000 numbers
// 300 arrays deep took 9 s. A small pair is asked again sooner than it is looked up; eqSteps: the items under it)
const EQ_KEEP = 256;
let eqKnown = null, eqSteps = 0;
function deepEqual(a, b) {
  if (a === b) return true;
  if (eqKnown === null || a === null || typeof a !== 'object' || b === null || typeof b !== 'object') return equalNow(a, b);
  if (eqKnown.size) { const k = eqKnown.get(a); if (k !== undefined && k.has(b)) return k.get(b); }
  const s = eqSteps, r = equalNow(a, b);
  if (eqSteps - s >= EQ_KEEP) { let k = eqKnown.get(a); if (k === undefined) eqKnown.set(a, k = new Map()); k.set(b, r); }
  return r;
}
function equalNow(a, b) {
  const ta = kind(a), tb = kind(b);
  if (ta === 'decimal' && tb === 'decimal') return numCompare(a, b) === 0;
  if (ta !== tb) return false;
  if (ta === 'array') {
    if (a.length !== b.length) return false;
    eqSteps += a.length;
    // (loops: every() took two calls more a level, and in a worker 900 levels of lists ran out of stack -- said as "deeper than 1000 levels")
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  if (ta === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    eqSteps += ka.length;
    for (const k of ka) if (!Object.hasOwn(b, k) || !deepEqual(a[k], b[k])) return false; // (own: "toString" in any object)
    return true;
  }
  return false;
}