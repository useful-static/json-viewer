#!/usr/bin/env bash
# json.place browser smoke: serve the repo on a loopback port, boot the app in
# headless Chromium driven over CDP in REAL time (virtual-time stalls network
# fetches), require SMOKE OK. Verifies the port is free and the server is ready.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-18199}"
CDP_PORT="${CDP_PORT:-19222}"
CHROME="${CHROME:-chromium}"
command -v "$CHROME" >/dev/null || { echo "SMOKE FAIL: $CHROME not found"; exit 1; }
if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then
  echo "SMOKE FAIL: port $PORT already in use"; exit 1
fi

python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SRV=$!
trap 'kill "$SRV" 2>/dev/null || true' EXIT
ready=0
for _ in $(seq 1 40); do
  if curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/index.html"; then ready=1; break; fi
  sleep 0.25
done
[ "$ready" = 1 ] || { echo "SMOKE FAIL: server never became ready on $PORT"; exit 1; }

OUT="$(mktemp)"
CHROME="$CHROME" CDP_PORT="$CDP_PORT" node --experimental-websocket tests/cdp-perf.mjs \
  "http://127.0.0.1:$PORT/tests/smoke.html" result "SMOKE OK" "SMOKE FAIL" > "$OUT" 2>/dev/null || true

VERDICT="$(grep -o 'SMOKE OK ([0-9]* checks)' "$OUT" | head -1 || true)"
if [ -n "$VERDICT" ]; then
  echo "$VERDICT"
  rm -f "$OUT"
else
  echo "SMOKE FAIL: no rendered SMOKE OK verdict"
  cat "$OUT"
  rm -f "$OUT"
  exit 1
fi