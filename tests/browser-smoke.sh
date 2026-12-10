#!/usr/bin/env bash
# json.place browser smoke: serve the repo on loopback, boot the app in headless
# Chromium, and require SMOKE OK. Self-contained; names no internal host.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-8099}"
CHROME="${CHROME:-chromium}"
command -v "$CHROME" >/dev/null || { echo "SMOKE FAIL: $CHROME not found"; exit 1; }

python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SRV=$!
trap 'kill "$SRV" 2>/dev/null || true' EXIT
sleep 1

OUT="$(mktemp)"
"$CHROME" --headless --disable-gpu --no-sandbox --virtual-time-budget=20000 \
  --dump-dom "http://127.0.0.1:$PORT/tests/smoke.html" > "$OUT" 2>/dev/null || true

# The rendered verdict only: the inline script source builds the marker from
# concatenated parts, so "SMOKE OK (" never appears in the source itself.
VERDICT="$(grep -o 'SMOKE OK ([0-9]* checks)' "$OUT" | head -1 || true)"
if [ -n "$VERDICT" ]; then
  echo "$VERDICT"
  rm -f "$OUT"
else
  echo "SMOKE FAIL: no rendered SMOKE OK verdict"
  grep -o 'SMOKE FAIL:[^<]*' "$OUT" | head -1 || true
  rm -f "$OUT"
  exit 1
fi