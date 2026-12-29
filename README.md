# json.place

A private, fast JSON viewer and workbench that runs entirely in the browser.
Paste, drop or open a JSON document and read it as syntax-highlighted code, an
expandable tree, a table, or a graph, with fuzzy search, formatting, minifying
and all-errors-at-once validation (the count is every problem; the list shows
the first 200). Numbers are kept losslessly, so big integers
survive a round trip. Insight tools: smart value previews (image, color, date,
URL, JWT), an inferred JSON Schema with validation, a per-field related-values
census, and CSV/JSON export. Workbench: edit with undo/redo and find and
replace, repair malformed JSON (and take JSON out of a log or other text around
it: a paste does so at once, a file with Repair), transform with JSONPath or jq,
diff two documents (a second one with a fault is repaired there), and keep a
local shelf
of saved documents. YAML is a document of its own (a `.yaml`/`.yml` file or
URL, one served as `application/yaml`, a pasted text -- or a file or URL whose
name says nothing of its kind -- that reads as YAML, a `#yaml=` link): shown, edited,
formatted, saved and shared as YAML, while its values -- converted to JSON in
the worker, each keeping its place in the YAML -- feed the tree and every
query. Export converts between the two, numbers exact both ways (`js/yaml.js`;
Export YAML writes an exponent as YAML 1.1 reads it too: `1E5` as `1.0e+5`).
A CSV/TSV table comes in too, unadvertised (a `.csv`/`.tsv` file or URL, one
served as `text/csv`, a pasted table, or a file or URL whose name says nothing
of its kind that reads as one): an array of one object per row, keyed by the
header, numbers as written, an empty cell null and a quoted cell text -- but
one holding an object's or array's JSON, which reads as that value
(`js/csv-import.js`);
the CSV export reads back as the same values (but a member a row lacks,
which reads back as null, a string that is itself
an object's or array's JSON, which reads back as that value, and one a
spreadsheet would run as a formula -- `=`, `+`, `-`, `@`, a tab or a carriage
return first, unless it is a number -- which is written with a `'` before it). An array of arrays exports as rows of its
elements; in an array of objects, an item that is no object fills a `value`
column, in the table as in the CSV. A gzip file (`.json.gz`, or a URL served as
gzip; several members too) is unpacked as it opens.

The document is parsed in the browser and never uploaded. No account, no ads,
no tracking. A `?src=` address is part of the page's own address, so
json.place's server receives it (not the document); a share link leaves it
out. Besides its own files, the page loads the site list of its sibling sites
from known.name (no cookies, no referrer, no document data), and a remote
image preview loads only when asked, contacting that image's host. The app
works offline after one online visit (installable PWA; an installed app opens
`.json`, `.geojson`, `.jsonl`, `.ndjson`, `.jsonc`, `.json5`, `.yaml`, `.yml`,
`.csv`, `.tsv` and `.gz` files).

Limits: a document up to 100 MiB (of YAML or CSV, the JSON it makes too); a
share link up to 2 MiB (Firefox: 1 MiB; a warning past
32 KiB, which chat apps may cut); documents up to 10 MiB open in the editor,
larger ones read-only (Edit edits them; a YAML one past 1 MiB, as an edit
that makes a parse error converts all of it -- 28 s at 10 MiB); past 2 MiB the
editor does not highlight (it cost each key 100 ms at 10 MB); past 1 MiB
Undo goes back over the last 3 Formats or Minifies at most, and to the edits
before them only when there were no more (each keeps the whole text: 2.9 GB
after 100); the table shows
the first 1,000
columns (CSV export has all, or refuses and says so when the CSV is more than
the browser holds in one text); nesting up to 1,000 levels (deeper is a parse
error), in YAML up to 700 (deeper does not open). YAML is read as YAML 1.2: a
`<<` merge key merges only under a
`%YAML 1.1` line, otherwise it is an ordinary key. Back and Forward return to earlier
documents, a dropped or pasted one included, with their edits (the last 8, up
to 8 MiB each, kept in the page).

## URL API

- `?src=<json-url>` — fetch and open a document (the host must send CORS); an address with `&`, `#` or `+` in it percent-encoded. A link that still says `?url=` opens too.
- `?path=a.b[0].c` — select and scroll to a node after load.
- `#data=…` — a share link carrying the document in the URL fragment, which
  browsers never send to a server. Copy it with File → Share link. The node
  selected goes with it in the fragment too (`#path=…&data=…`): its keys are
  the document's.
- `#yaml=…` — the same, for a YAML document (shared as YAML).

## Develop

Vanilla ES modules, no framework. A few features lazy-load vendored
dependencies (MIT; yaml and jq-web ISC; gitignored -- the esm.sh bundles and
jq.wasm pinned by sha256, the npm packages by version and integrity): CodeMirror 6
(editing), jsonrepair (repair), jq-web + WASM (jq transforms), Ajv (schema
validation), yaml (YAML parsing and formatting).
Run `./fetch-deps.sh` to stage them; the viewer runs without them, each
feature degrading gracefully. `./build-wasm.sh` compiles the WebAssembly
parser (`wasm/parse.c`, clang + wasm-ld) into the gitignored
`wasm/parse.wasm`; without it the worker parses in JS. The deploy runs both.

```sh
./fetch-deps.sh     # stage vendor/ (CodeMirror, jsonrepair, jq-web, Ajv, yaml)
./build-wasm.sh     # wasm/parse.wasm (the tests need it)
npm test            # Node unit tests (parser, format, path, fuzzy, share, insight, workbench)
./tests/browser-smoke.sh   # headless Chromium boot + parse + insight + workbench smoke
```

Serve the directory over any static server (it must be http(s), not file://,
for the module worker and service worker):

```sh
python3 -m http.server 8080
```

## Performance

The parsed tree stays in the worker as flat typed arrays; the main thread
fetches only small descriptors (a window of children, a path's location, the
node at an offset). An edit re-parses only the elements or object around it.
Headless Chromium, `tests/perf.html` (`EDIT=1`), 3 runs, 2026-12-14 (boot and
the WebAssembly parse with `wasm/parse.wasm`, the JS parse without it):

| size | boot | worker parse (WebAssembly / JS) | worker round trip per edit |
|---|---|---|---|
| 10 MB | 392–411 ms | 45–49 / 148–150 ms | 1–50 ms |
| 50 MB | 883–920 ms | 241–250 / 659–672 ms | 1–50 ms |

An edit with no container around it (after the top value's end) or in a
text with syntax errors re-parses it all: 80 ms at 10 MB and 413–422 ms at
50 MB after the end; 297–313 ms in a 10 MB text with errors.

Download writes the text as it was opened while it is unedited (its bytes,
BOM and line ends); an edited one keeps a BOM it had, and its line ends are
CRLF when the opened text had a CRLF, else LF.

## Layout

- `js/json-parse.js` — lossless parser: node tree with source ranges, every
  syntax error at once (line/col), numbers kept as their exact literal.
- `js/format.js` — pretty-print / minify from the tree.
- `js/path.js`, `js/fuzzy.js`, `js/share.js`, `js/limits.js` — paths, search, share links, input caps.
- `js/json-compact.js`, `js/compact-query.js` — the worker's tree as typed arrays (strict and recovering parsers, the edit splice) and its queries and formatter.
- `wasm/parse.c`, `js/wasm-parse.js`, `build-wasm.sh` — the strict whole-text parser and the formatter in WebAssembly, the same arrays and text; JS when it is not built.
- `js/piece-text.js` — an edited text as pieces (no whole-text copy per edit).
- `js/worker.js` — parse/search/format/share off the main thread; the parsed tree stays here.
- `js/tree-query.js`, `js/tree-model.js` — worker-side tree queries (child windows, locate, offset) and the main-side segment row model.
- `js/tree-view.js`, `js/code-view.js`, `js/table-view.js`, `js/graph-view.js` — virtualized renderers (code view is the read-only fallback).
- `js/editor.js` — CodeMirror 6 editor (lazy-loaded) with undo/redo; falls back to the code view.
- `js/preview.js`, `js/schema.js`, `js/census.js`, `js/csv.js` — insight: value previews, schema inference, related-values census, CSV export.
- `js/busy.js` — the status bar's "opening big.json · 48.2 MB…" line, shown only for a load that takes over 150 ms.
- `js/hint.js` — object hints: a collapsed object's tree row names it ("name: item 123"), one rule for both trees' descriptors.
- `js/yaml-fast.js` — the common YAML (block maps and lists, plain scalars over several lines, one-line quoted ones, flows over several lines, `|` and `>` block scalars, comments, one document or several between `---` lines, a `%YAML 1.1` or `1.2` directive, a closing `...`, anchors and aliases, a value on the line below its key, a flow collection as the root) converted directly, the yaml library's answer exactly in ~10-18% of its time (5 MB: 0.47-0.79 s against 4.1-4.9 s; 5 MB of `---` documents with block scalars: 0.26-0.32 s against 2.5-2.6 s; a 0.5 MB CI file with an anchor and aliases in every job: 0.09 s against 267 s); anything else is the library's (`tests/yaml-fast.test.mjs` compares the two on generated and mutated documents).
- `js/yaml.js` — a YAML document: its JSON text and each value's YAML range (yamlDocument), an edit converted where it landed (yamlEdit: only the block-collection entries it touches), a large document converted in pieces side by side (yamlSplit / yamlJoin, the pieces in `js/yaml-piece-worker.js` helpers, which the page starts: `js/yaml-helpers.js`), Format (formatYaml) and JSON-to-YAML export (jsonToYaml), via vendor/yaml.mjs.
- `js/jsonpath.js`, `js/iregexp.js`, `js/diff.js`, `js/shelf.js` — workbench: JSONPath query (RFC 9535; its match/search by I-Regexp, RFC 9485, in linear time), structural diff, IndexedDB local shelf.
- `js/csv-import.js` — a CSV/TSV table read as an array of objects (and the sniffing of a text that names no kind).
- `js/jq-worker.js` — jq (jq-web, WebAssembly) in its own worker: Stop ends a run by ending the worker, and one that ran on a document over 8 MB is ended after it (its memory only grows).
- `js/lib-load.js`, `js/url-fail.js` — vendored libraries imported with retries; a failed fetch said plainly.
- `js/fold.js`, `js/menus.js`, `js/tall-scroll.js`, `js/common-ends.js` — the bar's fold into More, its menus, scrolling past the browser's element height, an edit's unchanged ends.
- `js/main.js` — app orchestration.
- `deps/cm-entry.mjs`, `deps/jq-entry.mjs` — CodeMirror and jq bundle entries; `fetch-deps.sh` esbuild-bundles it and stages jsonrepair/jq-web/Ajv/yaml.
- `sw.js`, `manifest.webmanifest` — offline install.

## License

Source available; see the repository. No warranty.