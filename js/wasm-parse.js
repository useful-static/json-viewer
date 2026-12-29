// json.place: parseCompact for a whole text, and formatCompact, through
// wasm/parse.wasm (C, see wasm/parse.c), else in JS. The results equal the JS
// ones in every field, and a syntax error throws BAIL as parseCompact does.
//
// The text goes in as UTF-8 (encodeInto); offsets come back in UTF-16 units.
// The JS parser runs instead when the module is not loaded (not built, or no
// WebAssembly), for a small text, for one with a lone surrogate (UTF-8 has no
// spelling of it, so two such keys could read as the same), or when the
// module runs out of memory. Each parse gets its own instance, dropped after:
// its memory (text, arrays) goes with it.
import { parseCompact, BAIL, settle } from './json-compact.js';
import { strEnd, strValue, formatCompact } from './compact-query.js';

let mod = null;
// min: chars below which the JS parser runs (about as fast as an instance);
// runs: parses the module did (the tests set min 0 and count); steps: the
// last one's ms per step (the perf probe prints them); noInstance: parses
// whose instance could not be made (they ran in JS)
export const wasmParse = { min: 1 << 16, runs: 0, steps: null, noInstance: 0 };

// compile the module (a URL, or its bytes); false if it cannot be had
// (no more than WASM_WAIT: a server that never answered held every parse
// behind it -- the JS parser runs instead)
const WASM_WAIT = 5000;
let loads = 0;
export async function loadWasm(src) {
  const mine = ++loads;
  let timer;
  const given = new Promise((res) => { timer = setTimeout(() => res('late'), WASM_WAIT); });
  const got = (async () => {
    if (typeof src === 'string' || src instanceof URL) {
      const res = await fetch(src);
      if (!res.ok) return null;
      return WebAssembly.compile(await res.arrayBuffer());
    }
    return WebAssembly.compile(src);
  })().catch(() => null);
  const m = await Promise.race([got, given]);
  clearTimeout(timer);
  // (it may come yet: later parses take it -- unless a later load answered)
  if (m === 'late') { got.then((late) => { if (late && mine === loads) mod = late; }); return false; }
  mod = m;
  return !!m;
}
export const wasmLoaded = () => !!mod;

// bytes: the text's own UTF-8 when the caller has it (a file or response
// read as bytes; see utf8Text): copied in, not encoded again
let written = 0; // (the UTF-8 bytes the last run was given)
export function parseFast(text, bytes = null) {
  if (!mod || text.length < wasmParse.min || !(text.isWellFormed ? text.isWellFormed() : false)) return parseCompact(text);
  const got = run(text, bytes);
  if (got) Object.defineProperty(got, 'written', { value: written, writable: true }); // (the text's length in bytes, not counted again; no part of the tree: not listed)
  return got || parseCompact(text); // (no instance, or out of memory)
}

// bytes read from a file or a response -> { text, utf8 }: the text as
// TextDecoder makes it (a leading BOM dropped), and utf8, the bytes that
// spell exactly that text -- or null when they are not valid UTF-8 (their
// decode then has U+FFFD in place of bad bytes, and only an encode of it
// matches it)
// Not UTF-8 (encoding says what it was read as, else null): UTF-16 by its BOM
// or, with none, by the zero bytes of its first ASCII characters (as RFC 4627
// tells them apart); bytes that are no UTF-8 by the charset the server named,
// or else as Windows-1252 (Latin-1's superset) -- read as UTF-8 they were
// U+FFFD, and the download lost every accented letter, said nowhere.
// (EUC-JP or EUC-KR by its bytes: each past ASCII at A1 or over -- EUC-JP's 8E and 8F beside -- and read strictly as one. Their pairs
// have UTF-8's shape two times in four: such files were "not valid UTF-8", most letters lost. A damaged UTF-8 text does not pass)
// (the whole of it, its end cut or not: by its first 256 KB a UTF-8 file of ASCII or Spanish that far, a bad byte
// after them, passed, and every "é" was "Ã©")
function isEuc(bytes) {
  const strict = (l) => { try { new TextDecoder(l, { fatal: true }).decode(bytes, { stream: true }); return true; } catch { return false; } };
  let jp = false; for (let i = 0; i < bytes.length; i++) { const b = bytes[i]; if (b >= 0x80 && b < 0xa1) { if (b !== 0x8e && b !== 0x8f) return false; jp = true; } }
  return strict('euc-jp') || (!jp && strict('euc-kr'));
}
export function utf8Text(bytes, charset = null) {
  const n = bytes.length;
  // (bytes that are no character in it -- a file cut in the middle of one -- come out as U+FFFD: counted, for the page to
  // say so, as it does of UTF-8's; a U+FFFD the file itself holds is none)
  const enc = (label) => {
    const text = new TextDecoder(label).decode(bytes); let bad = 0, i = text.indexOf('\ufffd');
    if (i >= 0) { try { new TextDecoder(label, { fatal: true }).decode(bytes); } catch { for (; i >= 0; i = text.indexOf('\ufffd', i + 1)) bad++; } }
    return { text, utf8: null, encoding: label === 'utf-16le' ? 'UTF-16LE' : label === 'utf-16be' ? 'UTF-16BE' : label, ...(bad ? { badBytes: bad } : null) };
  };
  // (UTF-32 by its BOM -- FF FE 00 00 read as UTF-16LE, NULs throughout; the
  // browser has no UTF-32 decoder: decoded here, a bad unit as U+FFFD)
  // (or with none, by its first character -- an ASCII one, as JSON's and
  // YAML's are -- spelled 00 00 00 xx or xx 00 00 00: read as Windows-1252,
  // NULs throughout, "17 problems")
  // (and its first units -- up to 64 -- each a code point, 0 to 10FFFF: a
  // binary header 0C 00 00 00 opened as UTF-32, and UTF-16 "\u0000…" so)
  const units32 = (le) => { for (let i = 0; i < Math.min(n, 256); i += 4) { const hi = le ? bytes[i + 3] : bytes[i], mid = le ? bytes[i + 2] : bytes[i + 1]; if (hi !== 0 || mid > 0x10) return false; } return true; };
  const nb32be = n >= 8 && n % 4 === 0 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] !== 0 && bytes[3] < 0x80 && units32(false);
  const nb32le = n >= 8 && n % 4 === 0 && bytes[0] !== 0 && bytes[0] < 0x80 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 0 && units32(true);
  const be32 = nb32be || (n >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff);
  if (be32 || nb32le || (n >= 4 && bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0)) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts = [];
    let cps = [], bad = 0;
    for (let i = nb32be || nb32le ? 0 : 4; i + 3 < n; i += 4) {
      const c = dv.getUint32(i, !be32);
      if (c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) { bad++; cps.push(0xfffd); } else cps.push(c);
      if (cps.length === 8192) { parts.push(String.fromCodePoint(...cps)); cps = []; }
    }
    if (cps.length) parts.push(String.fromCodePoint(...cps));
    if (n % 4) { bad++; parts.push('\ufffd'); }
    return { text: parts.join(''), utf8: null, encoding: be32 ? 'UTF-32BE' : 'UTF-32LE', ...(bad ? { badBytes: bad } : null) };
  }
  if (n >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return enc('utf-16le');
  if (n >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return enc('utf-16be');
  if (n >= 4 && bytes[0] !== 0 && bytes[1] === 0 && bytes[2] !== 0 && bytes[3] === 0) return enc('utf-16le');
  if (n >= 4 && bytes[0] === 0 && bytes[1] !== 0 && bytes[2] === 0 && bytes[3] !== 0) return enc('utf-16be');
  const bom = n >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  // (no BOM: UTF-16 the server named, or one whose NUL bytes all fall on one side of each pair -- "名前: 値" as
  // UTF-16LE is ASCII and NULs, valid UTF-8 too: read so, "TMR:\0 \0$P", unsaid. Checked as UTF-16 strictly)
  let named16 = null;
  if (charset && !bom) { try { const l = new TextDecoder(charset).encoding; if (l === 'utf-16le' || l === 'utf-16be') named16 = l; } catch { /* (unknown label) */ } }
  // (ISO-2022-JP the server named: ASCII bytes and escapes, valid UTF-8 too -- "名前" was read as "\u001b$BL>A0\u001b(B",
  // nothing said. By its escape: a text with none reads the same in both)
  if (charset && !bom && bytes.includes(0x1b)) { let l = ''; try { l = new TextDecoder(charset).encoding; } catch { /* (unknown label) */ } if (l === 'iso-2022-jp') return enc(l); }
  if (!bom) {
    let ev = 0, od = 0; const m = Math.min(n, 1024) & ~1;
    for (let i = 0; i < m; i++) if (bytes[i] === 0) { if (i & 1) od++; else ev++; }
    const guess = named16 ?? (od >= 2 && ev === 0 && od * 20 >= m ? 'utf-16le' : ev >= 2 && od === 0 && ev * 20 >= m ? 'utf-16be' : null) /* (a tenth of the pairs at least: two stray NULs in a text are no UTF-16) */;
    if (guess && n % 2 === 0) { try { new TextDecoder(guess, { fatal: true }).decode(bytes); return enc(guess); } catch { /* (not UTF-16 throughout: as before) */ } }
  }
  try {
    // (valid UTF-8 where the server named another charset -- \xc3\xa9 as é, "iso-8859-1" said: read as UTF-8, said so)
    let other = null;
    if (charset && !bom) { try { const l = new TextDecoder(charset).encoding; if (l !== 'utf-8') other = String(charset).slice(0, 40); /* (the header's own word: iso-8859-1 was said as windows-1252, the decoder's name for it) */ } catch { /* (unknown label) */ } }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return { text, utf8: bom ? bytes.subarray(3) : bytes, encoding: null, bom, ...(other && /[^\x00-\x7f]/.test(text.slice(0, 1 << 20)) ? { notNamed: other } : null) }; // (the decoder drops it: said, so Download writes it back)
  } catch {
    // UTF-8 with a few bad bytes -- it has a UTF-8 BOM, the server said
    // UTF-8, or it spells any char past ASCII as UTF-8 -- stays UTF-8, each
    // bad byte U+FFFD (read whole as Windows-1252, its good letters were all
    // garbled); else (a Latin-1 file's lone high bytes) the server's charset
    // or Windows-1252
    let named = null;
    if (charset) { try { named = new TextDecoder(charset).encoding; } catch { /* (a label TextDecoder does not know) */ } }
    // (by the high bytes' runs. UTF-8: each char past ASCII is a run of 2-4
    // bytes, a lead and continuations (80-BF); damaged, still that shape --
    // a cut char, a CESU-8 pair, C0 80, a lone surrogate. Windows-1252: a
    // letter is one byte between ASCII ones -- "Ren\xe9e" -- or two
    // letters side by side, the second no continuation -- "a\xe7\xe3o",
    // "Gr\xfc\xdfe". A run valid as UTF-8, or of its shape, counts for
    // UTF-8; a lone byte or another pair for Windows-1252; the more wins,
    // a tie Windows-1252 (one pair spelling a UTF-8 char by chance, C9 94 in
    // "\x93CAF\xc9\x94", is not UTF-8). A charset the server named wins.)
    if (named && named !== 'utf-8' && !bom) return enc(named); // (a BOM wins over the header: WHATWG's decode)
    // (a run's chars of UTF-8's shape: a lead C0-F7 and as many
    // continuations as it says -- C0 80 and a CESU-8 half included, which
    // are no valid UTF-8 but are its damage; each counts for UTF-8; a lone
    // byte, or a run with a byte of no such shape, once for Windows-1252)
    let u8 = 0, w1252 = 0, lone = 0;
    // (the whole file, to its first 100,000 runs: a byte bound -- 16 MB --
    // read a file whose accents came after it by no evidence, and a tie is
    // Windows-1252. A run is weighed by its first 64 bytes: a 100 MB run of
    // high bytes took seconds to weigh, for no other answer)
    // (ASCII skipped four bytes at a time: the whole file is read now)
    const w32 = bytes.byteOffset % 4 === 0 ? new Uint32Array(bytes.buffer, bytes.byteOffset, n >> 2) : null, wn = n >> 2;
    for (let i = 0; i < n && u8 + w1252 < 100000;) {
      if (bytes[i] < 0x80) {
        i++;
        if (w32 && (i & 3) === 0) { let w = i >> 2; while (w < wn && (w32[w] & 0x80808080) === 0) w++; i = w << 2; }
        continue;
      }
      let j = i + 1; while (j < n && bytes[j] >= 0x80) j++;
      if (j - i === 1) { if (j < n) { w1252++; if (!(bytes[i] <= 0x9f && bytes[j] >= 0x40 && bytes[j] <= 0x7e)) lone++; } i = j; continue; } // (81-9F before 40-7E: a Shift_JIS lead and its ASCII trail -- "ソ" is 83 5C -- no lone letter) // (a lone letter, "Ren\xe9e"; the file's last byte alone says nothing)
      const end = Math.min(j, i + 64);
      let k = i, odd = false;
      while (k < end) {
        const b0 = bytes[k], need = b0 >= 0xf8 ? -1 : b0 >= 0xf0 ? 3 : b0 >= 0xe0 ? 2 : b0 >= 0xc0 ? 1 : -1;
        let m = 0;
        if (need > 0) while (m < need && k + 1 + m < end && (bytes[k + 1 + m] & 0xc0) === 0x80) m++;
        if (need > 0 && m === need) { u8++; k += 1 + need; }
        // (a lead and continuations, too few, the run ending: a cut UTF-8 char
        // and "é…" in Windows-1252 alike -- counted for neither)
        // (or cut by the 64-byte window: no answer either way)
        else if (need > 0 && k + 1 + m === end && (m > 0 || end < j)) k = end;
        else { odd = true; k++; }
      }
      if (odd) w1252++;
      i = j;
    }
    if (bom || named === 'utf-8' || (u8 > w1252 && !(w1252 > 1 && w1252 * 3 >= u8 && isEuc(bytes)))) { // (EUC's runs of no UTF-8 shape are many: one damaged pair among a UTF-8 text's letters reads as EUC too)
      // (decoded once, as the answer says: both, for a 100 MB file, were seconds)
      const lossy = new TextDecoder('utf-8').decode(bytes);
      let bad = 0;
      for (let i = 0; i < lossy.length; i++) if (lossy.charCodeAt(i) === 0xfffd) bad++;
      return { text: lossy, utf8: null, encoding: 'utf-8', badBytes: bad, bom }; // (its BOM said, as the valid one's: dropped, a Latin-1 TSV behind one was refused as random, and Download left it off)
    }
    const r = enc(named || 'windows-1252');
    // (no lone high byte -- every one in a run, as double-byte East Asian
    // text's are -- and the bytes read whole as one of those: said beside
    // Windows-1252, which garbled "日本語" in Shift_JIS to "“ú–{Œê", unsaid)
    // (and only where the high bytes are many against the letters -- a
    // Latin text's "ação", "“Hello", "Œuvre" read as GBK too; read in its
    // first 256 KB, as a stream: the whole of 16 MB by four decoders was
    // 292% of the time to open it)
    // (by the runs, not against the letters -- a Japanese value under English
    // keys was 20% of them, and lost the note: at least half the high bytes
    // in runs of 4 or more -- two East Asian characters; a Latin text's are
    // runs of 1 or 2, "ação", "Größe". A Shift_JIS trail in 40-7E after its
    // lead, at an odd place in the run, counted in it: "日本語" is 93 FA 96 7B 8C EA)
    const head = bytes.subarray(0, 262144); let hiAll = 0, hiLong = 0, pairN = 0, pairK = 0, pairH = 0;
    for (let i = 0; i < head.length;) {
      if (head[i] < 0x80) { i++; continue; }
      // (k: the run's bytes, for a trail's place; h: its high bytes alone -- "x—y—z" in Windows-1252, an ASCII letter after each 97, was a run of 4)
      let j = i, k = 0, h = 0;
      while (j < head.length) { const c = head[j]; if (c >= 0x80) { j++; k++; h++; } else if (k % 2 === 1 && c >= 0x40 && c <= 0x7e && head[j - 1] >= 0x81 && head[j - 1] <= 0x9f) { j++; k++; } /* (a lead of 81-9F only: kana and the common kanji -- E0-EF are à to ï, before a letter in every Latin word: "Žďár" three times was Japanese) */ else break; }
      // (a run right after a letter or digit, its ASCII trails no part of it --
      // "x—y—z"; any other, all its bytes: "テスト" is 83 65 83 58 83 67, three
      // high bytes, and three-letter katakana words lost the note)
      const p = i > 0 ? head[i - 1] : 0, afterWord = (p >= 0x30 && p <= 0x39) || (p >= 0x41 && p <= 0x5a) || (p >= 0x61 && p <= 0x7a);
      // (and a run of two pairs alone, its ASCII trail none: cp1250 "Žďár" is 8E EF E1 'r', a Shift_JIS shape -- the note on a Czech town; "日本" with it)
      const w = afterWord || k < 6 ? h : k; hiAll += w; if (w >= 4) hiLong += w;
      if (!afterWord && k >= 4 && k < 6 && h < 4) { pairN++; pairK += k; pairH += h; }
      i = j;
    }
    // (three such two-pair words or more, all their bytes: one is a Czech
    // town as well as a Japanese word, a list of them is Japanese --
    // {"名前":"山田","住所":"東京"} lost the note)
    if (pairN >= 3) { hiAll += pairK - pairH; hiLong += pairK; }
    if (!named && !lone && w1252 && hiAll >= 4 && hiLong * 2 >= hiAll) {
      const maybe = ['shift_jis', 'euc-jp', 'gbk', 'big5', 'euc-kr'].filter((l) => { try { new TextDecoder(l, { fatal: true }).decode(head, { stream: head.length < n }); return true; } catch { return false; } });
      if (maybe.length) r.maybe = maybe.map((l) => (l === 'gbk' ? 'GBK' : l === 'big5' ? 'Big5' : l === 'euc-kr' ? 'EUC-KR' : l === 'euc-jp' ? 'EUC-JP' : 'Shift_JIS'));
    }
    return r;
  }
}

// formatCompact(c, opts) through the module: the same text and tree. The JS
// formatter runs for a recovered tree, a small or not well-formed text, one
// deeper than the parsers allow, or no module or instance. The text and the
// tree's arrays are copied in; the new offsets are copied out, so the
// instance's memory goes when this returns.
export const wasmFormat = { runs: 0, steps: null };
// tree -> its text's UTF-8 (a view of the parse's instance), for the trees the
// module parsed; an edit makes a new tree object, which has none
const utf8 = new WeakMap();
// (V8's longest string, in UTF-16 units; a UTF-8 byte makes at most one)
const STRING_MAX = 0x1fffffe8;
export function formatFast(c, opts = {}) {
  settle(c); // (the module reads its offsets whole)
  const text = String(c.text);
  // (indent 0 without minify: line breaks, no indent -- the module reads 0 as minify)
  if (!mod || c.errors || text.length < wasmParse.min || c.depth > 1000 || (!opts.minify && opts.indent === 0) || !(text.isWellFormed ? text.isWellFormed() : false)) return formatCompact(c, opts);
  return fmt(c, text, opts) || formatCompact(c, opts);
}

function fmt(c, text, opts) {
  const t = [performance.now()];
  let x;
  try { x = new WebAssembly.Instance(mod, {}).exports; } catch { return null; }
  const len = c.len, u8 = utf8.get(c);
  let room = u8 ? u8.length : text.length + (text.length >> 1), optr = x.fsetup(room, len), wrote;
  if (!optr) return null;
  const at = (i) => new Uint32Array(x.memory.buffer, optr, 12)[i];
  // a tree the module parsed: its UTF-8 is still in that instance (a copy,
  // not an encode); else encoded
  if (u8) { new Uint8Array(x.memory.buffer, at(0), room).set(u8); wrote = { read: text.length, written: room }; }
  else wrote = new TextEncoder().encodeInto(text, new Uint8Array(x.memory.buffer, at(0), room));
  if (wrote.read < text.length) {
    room = 3 * text.length; optr = x.fsetup(room, len);
    if (!optr) return null;
    wrote = new TextEncoder().encodeInto(text, new Uint8Array(x.memory.buffer, at(0), room));
  }
  t.push(performance.now());
  let b = x.memory.buffer;
  new Uint8Array(b, at(1), len).set(c.type.subarray(0, len));
  new Uint32Array(b, at(2), len).set(c.start.subarray(0, len));
  new Int32Array(b, at(4), len).set(c.first.subarray(0, len));
  new Int32Array(b, at(5), len).set(c.next.subarray(0, len));
  new Int32Array(b, at(7), len).set(c.keyStart.subarray(0, len));
  t.push(performance.now());
  if (x.format(wrote.written, opts.minify ? 0 : (opts.indent ?? 2))) return null;
  t.push(performance.now());
  b = x.memory.buffer; // (it may have grown)
  // (past the longest string the engine makes, Chrome's TextDecoder gives ""
  // -- that empty text took the document's place: refused instead)
  const bytes = at(9);
  if (bytes > STRING_MAX) throw new RangeError(`formatted text of ${bytes} bytes: past the longest string`);
  const out = new TextDecoder().decode(new Uint8Array(b, at(8), bytes));
  if (bytes && !out.length) throw new RangeError(`formatted text of ${bytes} bytes did not decode`);
  t.push(performance.now());
  const start = new Uint32Array(b, at(2), len).slice(), end = new Uint32Array(b, at(3), len).slice();
  const keyStart = new Int32Array(b, at(7), len).slice(), lineStarts = new Uint32Array(b, at(10), at(11)).slice();
  t.push(performance.now());
  wasmFormat.runs++;
  const ms = (i) => Math.round(t[i + 1] - t[i]);
  wasmFormat.steps = { textIn: ms(0), treeIn: ms(1), format: ms(2), decode: ms(3), treeOut: ms(4) };
  return {
    text: out,
    compact: {
      text: out, len, type: c.type, first: c.first, next: c.next, count: c.count,
      start, end, keyStart, lineStarts, nodes: c.nodes, depth: c.depth,
      dups: c.dups.map(([, key, v]) => [keyStart[v], key, v]),
    },
  };
}

function run(text, bytes) {
  const t = [performance.now()];
  let x;
  // (an instance reserves a large range of address space: where that is
  // short -- a 32-bit or memory-capped process -- it throws; the JS parser runs)
  try { x = new WebAssembly.Instance(mod, {}).exports; } catch { wasmParse.noInstance++; return null; }
  wasmParse.runs++;
  t.push(performance.now());
  // the caller's bytes, copied; else room for the UTF-8: 1.5 bytes a char,
  // or 3 (the most) when that is short
  let room = bytes ? bytes.length : text.length + (text.length >> 1), optr = x.setup(room), wrote;
  if (!optr) return null;
  const into = () => new Uint8Array(x.memory.buffer, new Uint32Array(x.memory.buffer, optr, 1)[0], room);
  if (bytes) { into().set(bytes); wrote = { read: text.length, written: room }; }
  else wrote = new TextEncoder().encodeInto(text, into());
  if (wrote.read < text.length) {
    room = 3 * text.length; optr = x.setup(room);
    if (!optr) return null;
    wrote = new TextEncoder().encodeInto(text, new Uint8Array(x.memory.buffer, new Uint32Array(x.memory.buffer, optr, 1)[0], room));
  }
  t.push(performance.now());
  written = wrote.written;
  const rc = x.parse(wrote.written);
  t.push(performance.now());
  if (rc === 1) throw BAIL;
  if (rc !== 0) return null;
  // The tree's arrays are views of the instance's memory, not copies (~100 ms
  // at 50 MB): the memory lives as long as the tree does, and nothing grows
  // it after the parse (which would detach them). It holds the UTF-8 copy of
  // the text too, ~1 byte a char, for as long.
  const b = x.memory.buffer; // (after the parse: the memory may have grown)
  const o = new Uint32Array(b, optr, x.layout ? 18 : 17);
  // (the node arrays as long as their room, cap: an edit adding nodes then
  // updates them in place, no copy of the whole tree -- json-compact.js
  // editCompact; every reader stops at len)
  const len = o[11], nDups = o[15], nBig = o[16], cap = x.layout && x.layout() >= 2 ? Math.max(len, o[17]) : len; // (an older module: no out[17] -- parse.c layout)
  const end = new Uint32Array(b, o[3], cap);
  const keyStart = new Int32Array(b, o[7], cap);
  const first = new Int32Array(b, o[4], cap), next = new Int32Array(b, o[5], cap);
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
  const tree = {
    text, len,
    type: new Uint8Array(b, o[1], cap), start: new Uint32Array(b, o[2], cap), end,
    first, next, count: new Uint32Array(b, o[6], cap), keyStart,
    lineStarts: new Uint32Array(b, o[8], o[14]), nodes: len + o[12], depth: o[13], dups,
  };
  utf8.set(tree, new Uint8Array(b, o[0], wrote.written));
  return tree;
}
