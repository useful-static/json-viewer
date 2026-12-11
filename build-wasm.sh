#!/bin/bash
# build-wasm.sh -- compile wasm/parse.c into wasm/parse.wasm (not in git).
#
# The deploy's build command runs it (wrangler.jsonc), after fetch-deps.sh,
# in the exported commit; run it once in a checkout before the tests. Needs
# clang and wasm-ld (Debian: clang-19, lld-19), version 19 or 17 as named
# below, or WASM_CC / WASM_LD. Without the module the viewer parses in JS.

set -euo pipefail
IFS=$'\n\t'

# --- Helpers ---------------------------------------------------------------
log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# --- Toolchain -------------------------------------------------------------
# the first of the named tools on PATH
toolchain::find() {
    local t
    for t in "$@"; do
        if command -v "$t" >/dev/null 2>&1; then command -v "$t"; return 0; fi
    done
    return 1
}

# --- Orchestration ---------------------------------------------------------
main() {
    local here cc ld
    here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
    cc="${WASM_CC:-$(toolchain::find clang-19 clang-17 clang || true)}"
    ld="${WASM_LD:-$(toolchain::find wasm-ld-19 wasm-ld-17 wasm-ld || true)}"
    [[ -n "$cc" ]] || die "no clang (apt install clang-19)"
    [[ -n "$ld" ]] || die "no wasm-ld (apt install lld-19)"
    # -mbulk-memory: memcpy as memory.copy (no libc); -msimd128: the
    # compiler may vectorise (every current browser has it)
    "$cc" --target=wasm32 -O3 -nostdlib -fno-builtin -mbulk-memory -msimd128 \
        -fuse-ld="$ld" -Wl,--no-entry \
        -Wl,--max-memory=4294967296 -Wl,--strip-all \
        -o "$here/wasm/parse.wasm" "$here/wasm/parse.c"
    log "built wasm/parse.wasm ($(stat -c %s "$here/wasm/parse.wasm") bytes)"
}

main "$@"
