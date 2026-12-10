#!/usr/bin/env bash
# Stage the one third-party runtime M2 needs -- Ajv (JSON Schema validator,
# MIT) -- into vendor/ajv2020.mjs. A self-contained ESM bundle (draft 2020-12),
# gitignored and fetched here, pinned by sha256; a mismatch stages nothing.
# The viewer runs without it: only schema validation lazy-imports it.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="$HERE/vendor"
mkdir -p "$DEST"

AJV_VERSION="8.17.1"
AJV_URL="https://esm.sh/ajv@${AJV_VERSION}/es2022/dist/2020.bundle.mjs"
AJV_SHA="f54fad67645edac9398d4f809d18ca4da0e2074c240a9594e56a0ceb740b2e0b"

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
curl -fsSL --max-time 60 "$AJV_URL" -o "$tmp"
got="$(sha256sum "$tmp" | cut -d' ' -f1)"
if [ "$got" != "$AJV_SHA" ]; then
  echo "fetch-deps: Ajv sha256 mismatch ($got != $AJV_SHA); staging nothing" >&2
  exit 1
fi
cp "$tmp" "$DEST/ajv2020.mjs"
echo "staged vendor/ajv2020.mjs (ajv $AJV_VERSION, draft 2020-12, MIT)"