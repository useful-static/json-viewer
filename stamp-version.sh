#!/bin/bash
# stamp-version.sh -- name this build: version.txt and index.html's
# <meta name="jp-version"> get one hash of the app's files.
#
# The deploy's build command runs it last (wrangler.jsonc), in the exported
# commit. An open tab compares its own meta with version.txt (js/main.js
# checkVersion) and says when a newer json.place is live -- a tab left open
# loads its later files (workers, libraries) from whatever is served then.
# Not for a checkout: it rewrites index.html. Unstamped, the meta reads
# "dev" and the tab does not ask.

set -euo pipefail
IFS=$'\n\t'

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

cd "$(dirname "$0")"
grep -q '<meta name="jp-version" content="dev">' index.html || die 'index.html has no unstamped jp-version meta'
# (every served file the tab may load later: a library or the wasm changed
# alone was the same version)
shopt -s nullglob
# (files only: a directory among them stopped the build under pipefail)
# (and inside vendor/'s subdirectories: a file there changed alone was the
# same version)
ver=$( {
    for f in index.html sw.js manifest.webmanifest theme.* switcher.* llms.txt css/*.css js/*.js wasm/*.wasm help/*.html; do if [[ -f $f ]]; then cat -- "$f"; fi; done
    if [[ -d vendor ]]; then find vendor -type f -print0 | LC_ALL=C sort -z | xargs -0 -r cat --; fi
  } | sha256sum | cut -c1-16)
printf '%s\n' "$ver" > version.txt
sed -i "s|<meta name=\"jp-version\" content=\"dev\">|<meta name=\"jp-version\" content=\"$ver\">|" index.html
log "stamped $ver"
