#!/usr/bin/env bash
# Stage the M3 workbench dependencies into vendor/ (gitignored):
#   codemirror.mjs  - CodeMirror 6, esbuild-bundled from pinned @codemirror/* so
#                     the editor shares one @codemirror/state (editing/undo).
#   jsonrepair.mjs  - jsonrepair (MIT), self-contained ESM bundle.
#   jq.mjs + jq.wasm - jq-web (ISC; jq 1.7, MIT), jq transforms: esbuild-bundled
#                     from the pinned npm package (deps/jq-entry.mjs); the wasm,
#                     beside it, is fetched when jq first runs.
#   ajv2020.mjs     - Ajv (MIT), M2 schema validation (kept from M2).
#   yaml.mjs        - yaml (ISC), YAML import (js/yaml.js).
# Downloads are pinned by sha256 (npm packages by version and npm's integrity
# check, the jq wasm by sha256 too); a mismatch stages nothing. The viewer runs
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
  jq-web@0.6.2 esbuild@0.28.2
./node_modules/.bin/esbuild deps/cm-entry.mjs --bundle --format=esm --target=es2022 \
  --outfile="$DEST/codemirror.mjs" --log-level=warning
echo "staged vendor/codemirror.mjs (CodeMirror 6, esbuild)"

# 2. jsonrepair (self-contained ESM).
fetch_sha "https://esm.sh/jsonrepair@3.8.0/es2022/jsonrepair.bundle.mjs" \
  "42d35e0864e78da61214f92225d1a5f0a226281ec97a9144c494f1c02fc85e62" "jsonrepair.mjs"

# 3. jq-web via esbuild. In a worker its wasm is looked for beside the worker
# (js/); __filename, which it reads first, names this bundle instead. Node's
# fs/path/crypto are on a branch a browser never takes.
JQ_WASM_SHA=18d8a3955d212fedd5065e38051397e3041bffc55de09f83aea0ae9da8cb47db
got="$(sha256sum node_modules/jq-web/jq.wasm | cut -d' ' -f1)"
if [ "$got" != "$JQ_WASM_SHA" ]; then echo "fetch-deps: sha256 mismatch for jq.wasm ($got)" >&2; exit 1; fi
./node_modules/.bin/esbuild deps/jq-entry.mjs --bundle --format=esm --target=es2022 --platform=browser \
  --external:fs --external:path --external:crypto \
  --banner:js="var __filename = new URL('jq.mjs', import.meta.url).href;" \
  --outfile="$DEST/jq.mjs" --log-level=warning
cp node_modules/jq-web/jq.wasm "$DEST/jq.wasm"
echo "staged vendor/jq.mjs + vendor/jq.wasm (jq-web 0.6.2, esbuild)"

# 4. Ajv (M2 schema validation).
fetch_sha "https://esm.sh/ajv@8.17.1/es2022/dist/2020.bundle.mjs" \
  "f54fad67645edac9398d4f809d18ca4da0e2074c240a9594e56a0ceb740b2e0b" "ajv2020.mjs"

# 5. yaml (ISC): YAML import (js/yaml.js); self-contained ESM.
fetch_sha "https://esm.sh/yaml@2.9.1/es2022/yaml.bundle.mjs" \
  "6bc87d41028a00bb6e7d0a59a1c37f4d8b694ff9018768cd707b453841e46977" "yaml.mjs"

echo "fetch-deps: all M3 dependencies staged"