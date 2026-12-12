#!/usr/bin/env bash
# Stage the M3 workbench dependencies into vendor/ (gitignored):
#   codemirror.mjs  - CodeMirror 6, esbuild-bundled from pinned @codemirror/* so
#                     the editor shares one @codemirror/state (editing/undo).
#   jsonrepair.mjs  - jsonrepair (MIT), self-contained ESM bundle.
#   jq.mjs + jq.wasm - jq-web (MIT), jq transforms; the wasm is fetched at runtime
#                     via locateFile -> vendor/jq.wasm.
#   ajv2020.mjs     - Ajv (MIT), M2 schema validation (kept from M2).
#   yaml.mjs        - yaml (ISC), YAML import (js/yaml.js).
# Downloads are pinned by sha256; a mismatch stages nothing. The viewer runs
# without these: each feature lazy-imports its dependency.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"
DEST="$HERE/vendor"
mkdir -p "$DEST"

fetch_sha() { # url sha dest
  local tmp; tmp="$(mktemp)"
  curl -fsSL --max-time 90 "$1" -o "$tmp"
  local got; got="$(sha256sum "$tmp" | cut -d' ' -f1)"
  if [ "$got" != "$2" ]; then echo "fetch-deps: sha256 mismatch for $3 ($got)" >&2; rm -f "$tmp"; exit 1; fi
  cp "$tmp" "$DEST/$3"; rm -f "$tmp"
  echo "staged vendor/$3"
}

# 1. CodeMirror 6 via esbuild (pinned packages + esbuild).
npm install --no-save --no-audit --no-fund --silent \
  codemirror@6.0.2 @codemirror/lang-json@6.0.2 @codemirror/lang-yaml@6.1.3 @codemirror/lint@6.9.8 \
  @codemirror/state@6.7.6 @codemirror/view@6.44.3 @codemirror/commands@6.11.2 \
  @codemirror/language@6.13.1 @codemirror/search@6.7.3 @codemirror/autocomplete@6.20.4 \
  esbuild@0.28.2
./node_modules/.bin/esbuild deps/cm-entry.mjs --bundle --format=esm --target=es2022 \
  --outfile="$DEST/codemirror.mjs" --log-level=warning
echo "staged vendor/codemirror.mjs (CodeMirror 6, esbuild)"

# 2. jsonrepair (self-contained ESM).
fetch_sha "https://esm.sh/jsonrepair@3.8.0/es2022/jsonrepair.bundle.mjs" \
  "42d35e0864e78da61214f92225d1a5f0a226281ec97a9144c494f1c02fc85e62" "jsonrepair.mjs"

# 3. jq-web JS + WASM.
fetch_sha "https://esm.sh/jq-web@0.5.1/es2022/jq-web.bundle.mjs" \
  "77859b04a8eb2a45a27e06ad7c4666bd5ad30d2a9f2e4dc0e1b16228c00e851d" "jq.mjs"
fetch_sha "https://esm.sh/jq-web@0.5.1/jq.wasm.wasm" \
  "6def1d6cface91c42944793b61c8bbe41fd66349366200f0112509689a5e65b5" "jq.asm.bundle.wasm"

# 4. Ajv (M2 schema validation).
fetch_sha "https://esm.sh/ajv@8.17.1/es2022/dist/2020.bundle.mjs" \
  "f54fad67645edac9398d4f809d18ca4da0e2074c240a9594e56a0ceb740b2e0b" "ajv2020.mjs"

# 5. yaml (ISC): YAML import (js/yaml.js); self-contained ESM.
fetch_sha "https://esm.sh/yaml@2.9.1/es2022/yaml.bundle.mjs" \
  "6bc87d41028a00bb6e7d0a59a1c37f4d8b694ff9018768cd707b453841e46977" "yaml.mjs"

echo "fetch-deps: all M3 dependencies staged"