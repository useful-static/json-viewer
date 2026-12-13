// json.place: parseCompact (js/json-compact.js, the whole-text strict parse)
// and formatCompact (js/compact-query.js) in C for WebAssembly. Built by build-wasm.sh into
// wasm/parse.wasm (not in git); js/wasm-parse.js drives it and falls back to
// the JS parser when it is missing.
//
// Input: the document's UTF-8 bytes (TextEncoder.encodeInto). Output: the same
// typed arrays the JS parser makes, with OFFSETS IN UTF-16 UNITS (the text's
// own): outside strings only ASCII is valid JSON, and inside a string every
// continuation byte is one unit fewer, except a 4-byte sequence, which is two
// units. Duplicate keys: an object's keys are compared in place, as the JS
// parser does; an object past SMALL keys, or with a key holding an escape (two
// spellings of one key), is listed instead and js/wasm-parse.js checks it
// with decoded keys, as the JS parser does from that point.
typedef unsigned char u8;
typedef unsigned int u32;
typedef int i32;

enum { OBJ = 1, ARR = 2, STR = 3, NUM = 4, TRUE_ = 5, FALSE_ = 6, NUL = 7 };
#define MAX_DEPTH 1000
#define SMALL 16

static const u8 *T;
static u32 N, pos, shift; // shift: bytes - UTF-16 units read so far (offset = pos - shift)
static u8 *type;
static u32 *start, *end_, *count;
static i32 *first, *next, *keyStart;
static u32 cap, len, keys, maxDepth;
static u32 *lines, nLines, linesCap;
static u32 *kSpan, kTop, kCap; // byte spans [ks, ke) of the open objects' keys
static u32 *dups, nDups, dupsCap; // (key offset, member id, object id) per repeated key
static u32 *big, nBig, bigCap; // objects whose keys js/wasm-parse.js checks
static int fail; // 1 syntax error, 2 out of memory

// memory: a bump allocator over linear memory (growing it as needed); a grown
// array is copied to a new place, its old one left (a parse's instance is dropped after)
extern u8 __heap_base;
static u32 heapTop;
static void *take(u32 bytes) {
  u32 p = (heapTop + 7) & ~7u;
  if (p + bytes < p) { fail = 2; return 0; }
  u32 need = (p + bytes + 65535) >> 16, have = __builtin_wasm_memory_size(0);
  if (need > have && __builtin_wasm_memory_grow(0, need - have) == (unsigned)-1) { fail = 2; return 0; }
  heapTop = p + bytes;
  return (void *)p;
}
static void *regrow(void *old, u32 bytes, u32 newBytes) {
  void *p = take(newBytes);
  if (p) __builtin_memcpy(p, old, bytes);
  return p;
}
#define GROW(arr, n, capv, add) do { if ((n) + (add) > (capv)) { u32 c2_ = (capv) * 2 + (add); u32 *g_ = regrow(arr, 4 * (capv), 4 * c2_); if (!g_) { fail = 2; return 0; } arr = g_; capv = c2_; } } while (0)

#define FAIL() do { if (!fail) fail = 1; return 0; } while (0)
// No bounds checks: parse() puts 8 zero bytes after the text, and a 0 stops
// every scan (it is no JSON token, a string fails at it as a control char),
// so no read passes N + 5 (word() looks 4 past a token's first byte).
#define at(p) T[p]
#define DIGIT(c) ((c) >= '0' && (c) <= '9')

static int wsLoop(void);
// white space: one compare when there is none (inlined), the loop when there is
static inline int ws(void) { return T[pos] > 32 ? 1 : wsLoop(); }
static int wsLoop(void) {
  for (;;) {
    u8 c = at(pos);
    if (c == 32 || c == 9 || c == 13) pos++;
    else if (c == 10) {
      pos++;
      // (no room check: lines has room for a line per byte, see parse() --
      // with one here the white-space loop ran ~30% of the whole parse slower)
      lines[nLines++] = pos - shift;
      while (at(pos) == 32) pos++;
    } else return 1;
  }
}
// (no room check: the node arrays have room for every node a text of n bytes
// can make, see parse() -- with one here the parse ran ~15% slower)
static inline u32 alloc(u8 t) {
  type[len] = t; start[len] = pos - shift; first[len] = -1; next[len] = -1; count[len] = 0; keyStart[len] = -1;
  return len++;
}
static int hex(u8 h) { return DIGIT(h) || (h >= 'A' && h <= 'F') || (h >= 'a' && h <= 'f'); }
// past a string at pos (a '"'): 1, or 2 if it holds an escape; 0 on a syntax error
static int string(void) {
  pos++;
  int esc = 0;
  for (;;) {
    u8 c = T[pos++];
    if (c == '"') return 1 + esc;
    if (c == '\\') {
      esc = 1;
      u8 d = T[pos++];
      if (d == 'u') { for (int i = 0; i < 4; i++) { if (!hex(T[pos])) FAIL(); pos++; } }
      else if (!(d == '"' || d == '\\' || d == '/' || d == 'b' || d == 'f' || d == 'n' || d == 'r' || d == 't')) FAIL();
    } else if (c < 32) FAIL();
    else if (c >= 0x80) {
      if ((c & 0xc0) == 0x80) shift++; // a continuation byte: no unit of its own
      else if (c >= 0xf0) shift--; // a 4-byte sequence: two units (a surrogate pair)
    }
  }
}
static int number(void) {
  if (at(pos) == '-') pos++;
  u8 c = at(pos);
  if (c == '0') pos++;
  else if (c >= '1' && c <= '9') { pos++; while (DIGIT(at(pos))) pos++; }
  else FAIL();
  if (at(pos) == '.') { pos++; if (!DIGIT(at(pos))) FAIL(); while (DIGIT(at(pos))) pos++; }
  c = at(pos);
  if (c == 'e' || c == 'E') { pos++; c = at(pos); if (c == '+' || c == '-') pos++; if (!DIGIT(at(pos))) FAIL(); while (DIGIT(at(pos))) pos++; }
  return 1;
}
static u32 value(u32 depth);
// ids are 0-based and the root is id 0, so a failed child returns 0 with fail set
static u32 word(const char *w, u32 n, u8 t) {
  for (u32 i = 0; i < n; i++) if (at(pos + i) != (u8)w[i]) FAIL();
  u32 id = alloc(t); if (fail) return 0;
  pos += n; end_[id] = pos - shift;
  return id;
}
static u32 object(u32 depth) {
  u32 id = alloc(OBJ); if (fail) return 0;
  pos++;
  if (!ws()) return 0;
  if (at(pos) == '}') { pos++; end_[id] = pos - shift; return id; }
  i32 last = -1;
  u32 cnt = 0, k0 = kTop;
  int listed = 0; // its keys are checked by js/wasm-parse.js
  for (;;) {
    if (!ws()) return 0;
    if (at(pos) != '"') FAIL();
    u32 ks = pos, ko = pos - shift;
    int s = string(); if (!s) return 0;
    u32 ke = pos;
    keys++;
    if (!ws()) return 0;
    if (at(pos) != ':') FAIL();
    pos++;
    u32 v = value(depth + 1); if (fail) return 0;
    keyStart[v] = ko;
    if (!listed && (s == 2 || cnt == SMALL)) {
      listed = 1; kTop = k0;
      GROW(big, nBig, bigCap, 1);
      big[nBig++] = id;
    }
    if (!listed) {
      u32 kl = ke - ks; int dup = 0;
      for (u32 i = k0; i < kTop && !dup; i += 2) {
        u32 a = kSpan[i];
        if (kSpan[i + 1] - a != kl) continue;
        u32 q = 1;
        while (q < kl && T[a + q] == T[ks + q]) q++;
        dup = q == kl;
      }
      if (dup) { GROW(dups, nDups, dupsCap, 3); dups[nDups++] = ko; dups[nDups++] = v; dups[nDups++] = id; }
      else { GROW(kSpan, kTop, kCap, 2); kSpan[kTop++] = ks; kSpan[kTop++] = ke; }
    }
    if (last < 0) first[id] = v; else next[last] = v;
    last = v; cnt++;
    if (!ws()) return 0;
    u8 c = at(pos);
    if (c == ',') { pos++; continue; }
    if (c == '}') { pos++; break; }
    FAIL();
  }
  kTop = k0;
  count[id] = cnt; end_[id] = pos - shift;
  return id;
}
static u32 array(u32 depth) {
  u32 id = alloc(ARR); if (fail) return 0;
  pos++;
  if (!ws()) return 0;
  if (at(pos) == ']') { pos++; end_[id] = pos - shift; return id; }
  i32 last = -1;
  u32 cnt = 0;
  for (;;) {
    u32 v = value(depth + 1); if (fail) return 0;
    if (last < 0) first[id] = v; else next[last] = v;
    last = v; cnt++;
    if (!ws()) return 0;
    u8 c = at(pos);
    if (c == ',') { pos++; continue; }
    if (c == ']') { pos++; break; }
    FAIL();
  }
  count[id] = cnt; end_[id] = pos - shift;
  return id;
}
static u32 value(u32 depth) {
  if (depth > maxDepth) maxDepth = depth;
  if (depth > MAX_DEPTH) FAIL();
  if (!ws()) return 0;
  u8 c = at(pos);
  if (c == '{') return object(depth);
  if (c == '[') return array(depth);
  if (c == '"') { u32 id = alloc(STR); if (fail) return 0; if (!string()) return 0; end_[id] = pos - shift; return id; }
  if (c == '-' || DIGIT(c)) { u32 id = alloc(NUM); if (fail) return 0; if (!number()) return 0; end_[id] = pos - shift; return id; }
  if (c == 't') return word("true", 4, TRUE_);
  if (c == 'f') return word("false", 5, FALSE_);
  if (c == 'n') return word("null", 4, NUL);
  FAIL();
}

// out[]: pointers to text, type, start, end, first, next, count, keyStart,
// lines, dups, big; then len, keys, depth, nLines, nDups, nBig, cap
static u32 out[18];
// (the output's layout: 2, out[17] holds the node arrays' room -- a module
// before it has 17 words, so js/wasm-parse.js reads out[17] only from 2 on,
// a page's cached old parse.wasm with new JS included)
__attribute__((export_name("layout"))) u32 layout(void) { return 2; }
// room for `bytes` of UTF-8 text; returns out (out[0]: where to write it)
__attribute__((export_name("setup"))) u32 *setup(u32 bytes) {
  heapTop = (u32)&__heap_base; fail = 0;
  T = take(bytes + 8);
  out[0] = (u32)T;
  return fail ? 0 : out;
}
// parse the n bytes written: 0 ok, 1 syntax error, 2 out of memory
__attribute__((export_name("parse"))) u32 parse(u32 n) {
  N = n; pos = 0; shift = 0; len = 0; keys = 0; maxDepth = 0; kTop = 0; nDups = 0; nBig = 0; fail = 0;
  for (u32 i = 0; i < 8; i++) ((u8 *)T)[n + i] = 0; // the stop after the text (setup left room)
  // Room for all, of which only the pages written are ever touched. lines: a
  // start per '\n' and the first, at most n + 1. Nodes: each has a first byte
  // of its own; each but the root and a container's first value has its own
  // ',' before it; each closed container its own closer: 2 nodes - 1 -
  // unclosed <= n, and depth bounds the unclosed (at the error that stops a
  // parse) at MAX_DEPTH + 1 -- so nodes <= n / 2 + MAX_DEPTH / 2 + 1.
  cap = (n >> 1) + 1024; linesCap = n + 2; kCap = 2048; dupsCap = 96; bigCap = 64;
  if (!(type = take(cap)) || !(start = take(4 * cap)) || !(end_ = take(4 * cap)) || !(count = take(4 * cap)) || !(first = take(4 * cap))
      || !(next = take(4 * cap)) || !(keyStart = take(4 * cap)) || !(lines = take(4 * linesCap)) || !(kSpan = take(4 * kCap))
      || !(dups = take(4 * dupsCap)) || !(big = take(4 * bigCap))) return 2;
  nLines = 0;
  lines[nLines++] = 0;
  if (ws()) {
    if (pos >= N) fail = 1;
    else { value(0); if (!fail && ws() && pos != N) fail = 1; }
  }
  out[1] = (u32)type; out[2] = (u32)start; out[3] = (u32)end_; out[4] = (u32)first; out[5] = (u32)next; out[6] = (u32)count;
  out[7] = (u32)keyStart; out[8] = (u32)lines; out[9] = (u32)dups; out[10] = (u32)big;
  out[11] = len; out[12] = keys; out[13] = maxDepth; out[14] = nLines; out[15] = nDups; out[16] = nBig;
  out[17] = cap; // (the node arrays' room: an edit adding nodes takes it in place -- json-compact.js)
  return fail;
}

// ---- formatCompact (js/compact-query.js) for a strict tree, in its own
// instance: the text's UTF-8 and the tree's arrays are copied in, and the
// output is the formatted text's UTF-8 plus the new start/end/keyStart (written
// over the old, each read before it is written) and line starts. Offsets in and
// out are UTF-16 units: the walk visits nodes in text order, so one cursor
// (byte sb, unit su) moves forward over the source to each offset asked for.
static u8 *O; // output bytes
static u32 bp, oCap, off, ind, sb, su, fLen;
// O is the heap's last allocation, so it grows in place (no copy); memory past
// what is written is never touched, so a generous size costs nothing
static int fmtGrow(u32 n) {
  u32 c2 = oCap * 2 + n;
  if (c2 < oCap || !take((u32)O + c2 - heapTop)) return 0;
  oCap = c2;
  return 1;
}
#define ROOM(n) do { if (bp + (n) > oCap && !fmtGrow(n)) return 0; } while (0)
// the cursor to unit u, the start of a token: from the end of the last one
// (or the text's start) it crosses only white space and punctuation, all
// ASCII, one byte a unit (a string moves the cursor over itself, in str())
static inline void to(u32 u) { sb += u - su; su = u; }
static int nl(u32 d) {
  if (!ind) return 1;
  lines[nLines++] = off + 1; // (room for all: one a member, one a container)
  u32 n = 1 + ind * d;
  ROOM(n);
  // (locals: a store through a u8 * may alias O and bp, which would be
  // reloaded after every byte)
  u8 *o = O + bp, *e = o + n;
  *o++ = 10;
  while (o < e) *o++ = 32;
  bp += n; off += n;
  return 1;
}
static const char HEX[] = "0123456789abcdef";
static void uEsc(u32 u) { // \uxxxx, lowercase as JSON.stringify writes it
  O[bp++] = '\\'; O[bp++] = 'u';
  O[bp++] = HEX[u >> 12]; O[bp++] = HEX[(u >> 8) & 15]; O[bp++] = HEX[(u >> 4) & 15]; O[bp++] = HEX[u & 15];
  off += 6;
}
static u32 hexAt(u32 p) {
  u32 u = 0;
  for (int i = 0; i < 4; i++) { u8 h = T[p + i]; u = u * 16 + (h <= '9' ? h - '0' : (h | 32) - 'a' + 10); }
  return u;
}
// the string whose opening quote is at the cursor: copied as it is, or, when
// it holds an escape, written as JSON.stringify(its value) writes it; the
// cursor ends past it
static int str(void) {
  const u8 *s = T + sb + 1, *p = s;
  u32 units = 2; // (the quotes)
  for (;;) { // its end, unless an escape comes first
    u8 c = *p;
    if (c == '"') break;
    if (c == '\\') goto escaped;
    p++;
    if (c >= 0x80) units -= (c & 0xc0) == 0x80 ? 1 : c >= 0xf0 ? -1 : 0; // a continuation byte, a 4-byte lead
    units++;
  }
  {
    u32 n = (u32)(p - s) + 2;
    ROOM(n);
    u8 *o = O + bp;
    for (const u8 *q = s - 1, *e = p + 1; q < e;) *o++ = *q++;
    bp += n; off += units; su += units; sb += n;
    return 1;
  }
escaped:;
  u32 b;
  ROOM(1); O[bp++] = '"'; off++;
  b = sb + 1; units = 1;
  for (;;) {
    ROOM(12);
    u8 c = T[b];
    if (c == '"') { b++; units++; break; }
    if (c != '\\') { // a raw char: as it is
      u32 n = c < 0x80 ? 1 : c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : 2, k = c >= 0xf0 ? 2 : 1;
      for (u32 i = 0; i < n; i++) O[bp++] = T[b + i];
      b += n; units += k; off += k;
      continue;
    }
    u8 d = T[b + 1];
    u32 u;
    if (d != 'u') {
      b += 2; units += 2;
      u = d == 'b' ? 8 : d == 'f' ? 12 : d == 'n' ? 10 : d == 'r' ? 13 : d == 't' ? 9 : d; // '"' '\' '/' are themselves
    } else {
      u = hexAt(b + 2); b += 6; units += 6;
      if (u >= 0xd800 && u < 0xdc00 && T[b] == '\\' && T[b + 1] == 'u') { // a pair: one 4-byte char
        u32 lo = hexAt(b + 2);
        if (lo >= 0xdc00 && lo < 0xe000) {
          u32 cp = 0x10000 + ((u - 0xd800) << 10) + (lo - 0xdc00);
          O[bp++] = 0xf0 | (cp >> 18); O[bp++] = 0x80 | ((cp >> 12) & 63); O[bp++] = 0x80 | ((cp >> 6) & 63); O[bp++] = 0x80 | (cp & 63);
          b += 6; units += 6; off += 2;
          continue;
        }
      }
    }
    if (u == '"' || u == '\\') { O[bp++] = '\\'; O[bp++] = (u8)u; off += 2; }
    else if (u == 8 || u == 9 || u == 10 || u == 12 || u == 13) { O[bp++] = '\\'; O[bp++] = "btn?fr"[u - 8]; off += 2; }
    else if (u < 0x20 || (u >= 0xd800 && u < 0xe000)) uEsc(u); // a control char, a lone surrogate
    else if (u < 0x80) { O[bp++] = (u8)u; off++; }
    else if (u < 0x800) { O[bp++] = 0xc0 | (u >> 6); O[bp++] = 0x80 | (u & 63); off++; }
    else { O[bp++] = 0xe0 | (u >> 12); O[bp++] = 0x80 | ((u >> 6) & 63); O[bp++] = 0x80 | (u & 63); off++; }
  }
  ROOM(1); O[bp++] = '"'; off++;
  su += units; sb = b;
  return 1;
}
static int walk(u32 id, u32 d) {
  // (it reads type, start, first, next and keyStart only: no count -- a
  // member's next says whether a comma follows -- and no end -- a number is
  // scanned -- so neither is copied in; end is written)
  u8 t = type[id];
  u32 s = start[id];
  start[id] = off;
  if (t == OBJ || t == ARR) {
    ROOM(1); O[bp++] = t == OBJ ? '{' : '['; off++;
    if (first[id] >= 0) {
      for (i32 k = first[id]; k >= 0; k = next[k]) {
        if (!nl(d + 1)) return 0;
        if (t == OBJ) {
          to((u32)keyStart[k]); keyStart[k] = off;
          if (!str()) return 0;
          ROOM(2); O[bp++] = ':'; off++;
          if (ind) { O[bp++] = ' '; off++; }
        }
        if (!walk(k, d + 1)) return 0;
        if (next[k] >= 0) { ROOM(1); O[bp++] = ','; off++; }
      }
      if (!nl(d)) return 0;
    }
    ROOM(1); O[bp++] = t == OBJ ? '}' : ']'; off++;
  } else if (t == STR) { to(s); if (!str()) return 0; }
  else if (t == NUM) {
    to(s);
    u32 n = 0; // its length: the chars a number has (ASCII: units are bytes)
    for (u8 c; (c = T[sb + n]), DIGIT(c) || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E';) n++;
    ROOM(n);
    u8 *o = O + bp;
    for (const u8 *q = T + sb, *qe = q + n; q < qe;) *o++ = *q++;
    bp += n; sb += n; su += n; off += n;
  } else {
    const char *w = t == TRUE_ ? "true" : t == FALSE_ ? "false" : "null";
    u32 n = t == FALSE_ ? 5 : 4;
    ROOM(n);
    for (u32 i = 0; i < n; i++) O[bp++] = (u8)w[i];
    off += n;
  }
  end_[id] = off;
  return 1;
}
// room for `bytes` of UTF-8 text and a tree of n nodes; returns out, with
// out[0..7]: where to write the text, type, start, (end: written by format),
// first, next, (none: 0), keyStart
__attribute__((export_name("fsetup"))) u32 *fsetup(u32 bytes, u32 n) {
  heapTop = (u32)&__heap_base; fail = 0; fLen = n;
  if (!(T = take(bytes + 8)) || !(type = take(n)) || !(start = take(4 * n)) || !(end_ = take(4 * n)) || !(first = take(4 * n))
      || !(next = take(4 * n)) || !(keyStart = take(4 * n))) return 0;
  out[0] = (u32)T; out[1] = (u32)type; out[2] = (u32)start; out[3] = (u32)end_; out[4] = (u32)first; out[5] = (u32)next;
  out[6] = 0; out[7] = (u32)keyStart;
  return out;
}
// format the tree over the n bytes written, `indent` spaces a level (0:
// minified): 0 ok, 2 out of memory. out[8..11]: the output bytes, their
// count, the line starts, their count
__attribute__((export_name("format"))) u32 format(u32 n, u32 indent) {
  ind = indent; bp = 0; off = 0; sb = 0; su = 0;
  for (u32 i = 0; i < 8; i++) ((u8 *)T)[n + i] = 0; // the stop after the text (a number's scan ends there)
  linesCap = 2 * fLen + 2; oCap = 2 * n + 4096;
  if (!(lines = take(4 * linesCap)) || !(O = take(oCap))) return 2; // (O last: it grows in place)
  nLines = 0; lines[nLines++] = 0;
  if (!walk(0, 0)) return 2;
  out[8] = (u32)O; out[9] = bp; out[10] = (u32)lines; out[11] = nLines;
  return 0;
}
