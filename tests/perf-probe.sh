#!/usr/bin/env bash
# json.place browser perf probe: real-time boot, selection and tree-expand
# latency for 1/10/50 MB documents. One fresh headless Chromium per size (a
# multi-size iframe reload stalls in headless), driven over CDP.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="${PORT:-18196}"
CDP_PORT="${CDP_PORT:-19223}"
CHROME="${CHROME:-chromium}"
command -v "$CHROME" >/dev/null || { echo "PERF FAIL: $CHROME not found"; exit 1; }
if curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/"; then
  echo "PERF FAIL: port $PORT already in use"; exit 1
fi

node tests/gen-doc.mjs 1 10 50
python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" >/dev/null 2>&1 &
SRV=$!
trap 'kill "$SRV" 2>/dev/null || true' EXIT
ready=0
for _ in $(seq 1 40); do
  if curl -sf -o /dev/null --max-time 2 "http://127.0.0.1:$PORT/index.html"; then ready=1; break; fi
  sleep 0.25
done
[ "$ready" = 1 ] || { echo "PERF FAIL: server never became ready on $PORT"; exit 1; }

RESULTS=""
# EDIT=1 adds the editing arm (enter / keystroke / re-parse); SIZES overrides 1 10 50
EDITQ=""; [ "${EDIT:-0}" = 1 ] && EDITQ="&edit=1"
for mb in ${SIZES:-1 10 50}; do
  OUT="$(mktemp)"
  CHROME="$CHROME" CDP_PORT="$CDP_PORT" node --experimental-websocket tests/cdp-perf.mjs \
    "http://127.0.0.1:$PORT/tests/perf.html?mb=$mb$EDITQ" out "PERF DONE" > "$OUT" 2>/dev/null || true
  LINE="$(grep -oE "PERF mb=$mb [^<]*" "$OUT" | head -1 || true)"
  if [ -n "$LINE" ]; then RESULTS="$RESULTS$LINE\n"; else RESULTS="$RESULTS PERF mb=$mb NO RESULT\n"; fi
  rm -f "$OUT"
  sleep 1
done
printf "$RESULTS"