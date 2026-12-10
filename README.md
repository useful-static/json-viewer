# json.place

A private, fast JSON viewer that runs entirely in the browser. Paste, drop or
open a JSON document and read it as syntax-highlighted code, an expandable
tree, or a table, with fuzzy search, formatting, minifying and
all-errors-at-once validation. Numbers are kept losslessly, so big integers
survive a round trip. Insight tools: smart value previews (image, color, date,
URL, JWT), an inferred JSON Schema with validation, a per-field related-values
census, and CSV/JSON export.

The document is parsed in the browser and never uploaded. No account, no ads,
no tracking. The app works offline (installable PWA).

## URL API

- `?url=<json-url>` — fetch and open a document (the host must send CORS).
- `?path=a.b[0].c` — select and scroll to a node after load.
- `#data=…` — a share link carrying the document in the URL fragment, which
  browsers never send to a server. Copy it with the Share button.

## Develop

No build step: vanilla ES modules, a single lossless parser shared by the
browser worker and the tests. Schema validation lazy-loads one vendored
dependency (Ajv, MIT, draft 2020-12); run `./fetch-deps.sh` to stage it
(pinned by sha256, gitignored). The viewer runs without it.

```sh
./fetch-deps.sh     # stage vendor/ajv2020.mjs for schema validation
npm test            # Node unit tests (parser, format, path, fuzzy, share, insight)
./tests/browser-smoke.sh   # headless Chromium boot + parse + insight smoke
```

Serve the directory over any static server (it must be http(s), not file://,
for the module worker and service worker):

```sh
python3 -m http.server 8080
```

## Performance

M1.1 keeps the parsed tree in the worker; the main thread fetches only small
descriptors (a window of children, a path's location, the node at an offset).
End-to-end browser boot, selection and tree-expand (headless Chromium,
`./tests/perf-probe.sh`, realistic multi-line documents):

| size | boot | selection | tree expand | heap |
|---|---|---|---|---|
| 1 MB | 160 ms | 9 ms | 1 ms | 3 MB |
| 10 MB | 424 ms | 7 ms | 0 ms | 15 MB |
| 50 MB | 1.73 s | 13 ms | 1 ms | 67 MB |

Component costs (`node --max-old-space-size=8192 tests/perf-node.mjs`): the root
descriptor transferred at boot is ~0.1 ms (the M1 full-tree clone was 14.3 s at
50 MB); a 64-child window, locate and binary-search offset lookup are each
sub-millisecond; the row model is 2 segments for a 570k-child array. Worker-side
parse at 50 MB is ~2.5 s, minify ~1.5 s, search ~20 ms.

## Layout

- `js/json-parse.js` — lossless parser: node tree with source ranges, every
  syntax error at once (line/col), numbers kept as their exact literal.
- `js/format.js` — pretty-print / minify from the tree.
- `js/path.js`, `js/fuzzy.js`, `js/share.js`, `js/limits.js` — paths, search, share links, input caps.
- `js/worker.js` — parse/search/format/share off the main thread; the parsed tree stays here.
- `js/tree-query.js`, `js/tree-model.js` — worker-side tree queries (child windows, locate, offset) and the main-side segment row model.
- `js/tree-view.js`, `js/code-view.js`, `js/table-view.js` — virtualized renderers.
- `js/preview.js`, `js/schema.js`, `js/census.js`, `js/csv.js` — insight: value previews, schema inference, related-values census, CSV export.
- `js/main.js` — app orchestration.
- `fetch-deps.sh` — stages the vendored Ajv bundle for schema validation.
- `sw.js`, `manifest.webmanifest` — offline install.

## License

Source available; see the repository. No warranty.