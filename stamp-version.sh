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
export LC_ALL=C # (one file order on every host: en_US sorted yaml.js before yaml-piece-worker.js)
grep -q '<meta name="jp-version" content="dev">' index.html || die 'index.html has no unstamped jp-version meta'
# (every served file the tab may load later: a library or the wasm changed
# alone was the same version)
shopt -s nullglob
# (files only: a directory among them stopped the build under pipefail)
# (and inside vendor/'s subdirectories: a file there changed alone was the
# same version)
# (each file's name and length before its bytes: content moved from one
# file to the next was the same version; vendor/'s symlinks to files
# followed -- -xtype, not -L: a link loop stopped the build)
# (a file it cannot read stops the build: inside $( ) set -e is off, and the
# version was printed without it)
emit() { local n; n=$(wc -c < "$1") || exit 1; printf '%s\0%s\0' "$1" "$n"; cat -- "$1" || exit 1; }
ver=$( {
    for f in index.html sw.js manifest.webmanifest theme.* switcher.* llms.txt css/*.css js/*.js wasm/*.wasm help/*.html; do if [[ -f $f ]]; then emit "$f"; fi; done
    # (a link to a directory: its files went unhashed -- not followed, said)
    if [[ -d vendor ]] && [[ -n $(find vendor -type l -xtype d -print -quit) ]]; then die 'vendor/ has a symlink to a directory: copy it in'; fi
    if [[ -d vendor ]]; then find vendor -xtype f -print0 | sort -z | while IFS= read -r -d '' f; do emit "$f"; done; fi
  } | sha256sum | cut -c1-16)
[[ $ver =~ ^[0-9a-f]{16}$ ]] || die 'no version: a file could not be read'
printf '%s\n' "$ver" > version.txt
sed -i "s|<meta name=\"jp-version\" content=\"dev\">|<meta name=\"jp-version\" content=\"$ver\">|" index.html
log "stamped $ver"
