// json.place: parseCompact (js/json-compact.js, the whole-text strict parse)
// in C for WebAssembly, ~3x faster at 50 MB. Built by build-wasm.sh into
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
static int growNodes(void) {
  u32 c2 = cap * 2;
  if (c2 < cap || !(type = regrow(type, cap, c2)) || !(start = regrow(start, 4 * cap, 4 * c2)) || !(end_ = regrow(end_, 4 * cap, 4 * c2))
      || !(count = regrow(count, 4 * cap, 4 * c2)) || !(first = regrow(first, 4 * cap, 4 * c2)) || !(next = regrow(next, 4 * cap, 4 * c2))
      || !(keyStart = regrow(keyStart, 4 * cap, 4 * c2))) { fail = 2; return 0; }
  cap = c2;
  return 1;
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
      GROW(lines, nLines, linesCap, 1);
      lines[nLines++] = pos - shift;
      while (at(pos) == 32) pos++;
    } else return 1;
  }
}
static inline u32 alloc(u8 t) {
  if (len == cap && !growNodes()) return 0;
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
// lines, dups, big; then len, keys, depth, nLines, nDups, nBig
static u32 out[17];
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
  cap = (n >> 3) + 1024; linesCap = (n >> 4) + 1024; kCap = 2048; dupsCap = 96; bigCap = 64;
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
  return fail;
}
