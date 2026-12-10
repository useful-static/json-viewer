# json.place

A private, fast JSON viewer that runs entirely in the browser. Paste, drop or
open a JSON document and read it as syntax-highlighted code or an expandable
tree, with fuzzy search, formatting, minifying and all-errors-at-once
validation. Numbers are kept losslessly, so big integers survive a round trip.

The document is parsed in the browser and never uploaded. No account, no ads,
no tracking. The app works offline (installable PWA).

## URL API

- `?url=<json-url>` — fetch and open a document (the host must send CORS).
- `?path=a.b[0].c` — select and scroll to a node after load.
- `#data=…` — a share link carrying the document in the URL fragment, which
  browsers never send to a server. Copy it with the Share button.

## Develop

No build step and no runtime dependencies: vanilla ES modules, a single
lossless parser shared by the browser worker and the tests.

```sh
npm test            # Node unit tests (parser, format, path, fuzzy, share)
./tests/browser-smoke.sh   # headless Chromium boot + parse smoke on loopback
```

Serve the directory over any static server (it must be http(s), not file://,
for the module worker and service worker):

```sh
python3 -m http.server 8080
```

## Performance

Component costs on a generated array-of-objects document (Node 20,
`node --max-old-space-size=8192 tests/perf-node.mjs`):

| size | nodes | parse | clone to main | pathOf (per selection) | minify | search |
|---|---|---|---|---|---|---|
| 1 MB | 171 k | 76 ms | 181 ms | 16 ms | 33 ms | 10 ms |
| 10 MB | 1.7 M | 461 ms | 2.7 s | 41 ms | 320 ms | 13 ms |
| 50 MB | 8.5 M | 2.2 s | 14.3 s | 137 ms | 1.6 s | 24 ms |

The worker→main tree clone dominates large-document boot, and `pathOf` makes
each selection O(n); both are the next architecture work (keep the tree in the
worker, fetch children lazily, carry paths in rows). For end-to-end browser
timing, generate documents (`node tests/gen-doc.mjs`) and open `tests/perf.html`
in a browser.

## Layout

- `js/json-parse.js` — lossless parser: node tree with source ranges, every
  syntax error at once (line/col), numbers kept as their exact literal.
- `js/format.js` — pretty-print / minify from the tree.
- `js/path.js`, `js/fuzzy.js`, `js/share.js` — paths, search, share links.
- `js/worker.js` — parse/search/format off the main thread.
- `js/tree-view.js`, `js/code-view.js` — virtualized renderers.
- `js/main.js` — app orchestration.
- `sw.js`, `manifest.webmanifest` — offline install.

## License

Source available; see the repository. No warranty.