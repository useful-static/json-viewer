import { TAG_CHARS } from './hidden.js';
import { loadLib } from './lib-load.js';
import { keyLetter, modKey } from './keys.js';
import { yamlScalarClass, yamlIs11 } from './code-view.js';
import { mapCaret, mapRepairedRange, insideEscape } from './caret-map.js';
let look = null; // (the editor's theme and highlighting: one for every editor -- the library is one)
// (CodeMirror's own regexp Replace wrote "undefined" for a group that took no part: "(\d)(\d)?" to "$1.$2" made 3 "3.undefined".
// Its query's class is not exported: reached by the first query set in the find box)
let mended = false, replacing = false; // (replacing: the key or press under way is Replace's, and nothing is replaced yet)
function mendRegexp(query) {
  if (mended) return; mended = true;
  const P = Object.getPrototypeOf(new query.constructor({ search: '.', regexp: true }).create()), put = P.getReplacement;
  if (!put || !P.nextMatch || !P.prevMatch) return; // (another version of the library: left as it is)
  P.getReplacement = function (found) { replacing = false; return put.call(this, { match: Array.from(found.match, (s) => s ?? '') }); };
  // (a match of no characters where the caret stands -- "^", "$" -- was found again at each press: the next is the one after it. Replace's own first)
  const here = (state, m) => m.from === m.to && state.selection.main.empty && m.from === state.selection.main.head;
  // (and its next and previous read the text from the caret on, or up to it, as if it began or ended there: "^\s+" found a space inside
  // a line, "\d$" each digit of 12345 backwards, and "(?<=:\s)\d+" was no match where it stood marked -- Replace went on and
  // replaced nothing. Read from the line before, and to the end of the line after)
  const cursor = (spec, state, at, to) => {
    const d = state.doc, n = d.lineAt(at).number, c = spec.getCursor(state, d.line(Math.max(1, n - 1)).from, to);
    if (!('flat' in c)) return spec.getCursor(state, at, to); // (its search line by line reads the whole line already)
    c.matchPos = at; return c;
  };
  P.nextMatch = function (state, from, to) {
    const end = state.doc.length, c = cursor(this.spec, state, to, end).next(); if (!c.done && !replacing && here(state, c.value)) c.next(); if (!c.done) return c.value;
    const w = cursor(this.spec, state, 0, end).next(); return w.done || w.value.from >= from ? null : w.value;
  };
  const before = (spec, state, from, to) => {
    const d = state.doc, end = d.lineAt(Math.min(d.length, d.lineAt(to).to + 1)).to;
    for (let size = 1; ; size *= 2) { // (doubled: a line of 2 MB is read from its start each time)
      const start = Math.max(from, to - size * 1e4), c = cursor(spec, state, start, end); let was = null;
      while (!c.next().done && c.value.from <= to) if (c.value.to <= to && !here(state, c.value)) was = c.value;
      if (was && (start === from || was.from > start + 10)) return was;
      if (start === from) return null;
    }
  };
  P.prevMatch = function (state, from, to) { return before(this.spec, state, 0, from) || before(this.spec, state, to, state.doc.length); };
}
// (a marked text as the find box takes it to find itself: there "\n" "\t" "\r" "\\" stand for a line break, a tab, a return, a backslash.
// A backslash at a line's end too -- a shell command's in a YAML block -- its line break is written "\n" next: "\\n" was a backslash and an "n")
export const findText = (s, re) => (re ? s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&') : s.replace(/\\(?=[nrt\\\n])/g, '\\\\')).replace(/\n/g, '\\n');

// (the quote after the caret ends a string that began with one: not the apostrophe of it's, an inch sign, a quote in a block of YAML or
// the first of a '' there -- one typed before those at several carets was not put in, unsaid. Past what is parsed: taken for the end)
export function closesHere(tree, at, slice) {
  if (tree.length <= at) return true;
  const n = tree.resolveInner(at, 1);
  return n.from < at && n.to === at + 1 && slice(n.from, n.from + 1) === slice(at, at + 1);
}

// (kept once by name, the last: main.js mark)
const mark = (name) => { performance.clearMarks(name); performance.mark(name); };
// json.place editor (M3): a CodeMirror 6 editor for the code pane, lazy-loaded
// from vendor/codemirror.mjs. Returns null if the bundle is not staged, so the
// app falls back to the read-only code view. basicSetup carries undo/redo
// history, line numbers, fold gutter and search. Programmatic setText suppresses
// the change listener so loading/formatting does not feed back as an edit.
export async function createEditor(container, opts = {}) {
  let CM;
  mark('jp:edit-import');
  try { CM = await loadLib(new URL('../vendor/codemirror.mjs', import.meta.url), 'the editor', undefined, 'EditorView'); } catch (err) { if (opts.onLoadError) opts.onLoadError(err); return null; } // (asked again at a new URL next time: the failed import is kept)
  mark('jp:edit-imported');
  const { EditorView, EditorState, Text, basicSetup, json, yaml, Compartment, ViewPlugin, Decoration, syntaxTree, lintGutter, setDiagnostics, undo, redo, keymap, HighlightStyle, syntaxHighlighting, tags: t } = CM;
  ownText(Text);
  let suppress = false;
  // A large text goes in WITHOUT freezing the page: its line split (most of
  // the cost: one string per line) runs in ~8 ms slices, yielding between,
  // and the line tree grows chunk by chunk with it. Meanwhile edits are ignored (the
  // new text replaces them), the last diagnostics and selection asked for are
  // applied when it lands, and a newer setText abandons an older one.
  let gen = 0;
  let filling = true; // (from the start: until its first setText it holds nothing, and the caller's copy is the document -- read as "", a document was kept for Back, copied and saved empty)
  let wantDiags = null;
  let wantSel = null;
  // The user's edits since the caller last took them, composed into one
  // ChangeSet against the text the caller last handed over (setText). The
  // caller ships these to the worker, which holds that text too, so a pause in
  // typing never builds or copies the whole document on the main thread.
  let pending = null, composeWaiting = false;
  // the language (JSON or YAML) in a compartment: a document of the other
  // kind reconfigures it, and a new state (setText) starts in the current one
  let language = opts.language === 'yaml' ? 'yaml' : 'json';
  const lang = new Compartment();
  // (each quoted string, and a YAML key and value, its own left-to-right
  // isolate on a line with right-to-left text -- told to CodeMirror, so the
  // caret, selection and matches follow what is drawn: an Arabic key and
  // value were drawn value first; isolated in CSS alone the caret ran
  // backwards and a match split the word)
  const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]|\ud802[\udc00-\udfff]|\ud83a[\udc00-\udfff]/;
  const ISO = Decoration.mark({ attributes: { dir: 'ltr' }, bidiIsolate: 0 /* Direction.LTR */ });
  // a line's atoms, [from, to) each: a quoted string (a quote opening an atom
  // only -- צ'ארלי is one word), a plain run between the structure (": ",
  // ",", brackets, a "- " item) trimmed, a comment's text; each its own
  // isolate (a quote anywhere on a YAML line skipped its key and value rule:
  // "مفتاح: \"قيمة\" # تعليق" drew reversed)
  const atoms = (t) => {
    const out = [], n = t.length;
    let i = 0, start = -1;
    const close = (e) => { if (start >= 0) { let a = start, b = e; while (b > a && (t[b - 1] === ' ' || t[b - 1] === '\t')) b--; if (b > a) out.push([a, b]); start = -1; } };
    while (i < n) {
      const c = t[i];
      if (start < 0 && (c === '"' || c === "'")) {
        let j = i + 1;
        if (c === '"') { while (j < n && t[j] !== '"') j += t[j] === '\\' ? 2 : 1; }
        else { while (j < n) { if (t[j] === "'") { if (t[j + 1] === "'") { j += 2; continue; } break; } j++; } }
        j = Math.min(n, j + 1); out.push([i, j]); i = j; continue;
      }
      if (c === '#' && (i === 0 || t[i - 1] === ' ' || t[i - 1] === '\t') && language === 'yaml') { close(i); let a = i + 1; while (a < n && t[a] === ' ') a++; if (a < n) out.push([a, n]); break; }
      const colon = c === ':' && (i + 1 === n || t[i + 1] === ' ' || t[i + 1] === '\t' || language !== 'yaml');
      if (colon || c === ',' || c === '[' || c === ']' || c === '{' || c === '}') { close(i); i++; continue; }
      if (c === ' ' || c === '\t') { if (start < 0) { i++; continue; } }
      else if (start < 0) { if (c === '-' && (t[i + 1] === ' ' || i + 1 === n) && language === 'yaml') { i++; continue; } start = i; }
      i++;
    }
    close(n);
    return out;
  };
  const bidiIso = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = this.build(view); this.timer = 0; this.view = view; }
    // (an edit on a long line -- 200,000 characters: 33 ms a key, 1.9 before --
    // mapped at once, built again within 250 ms)
    update(u) {
      if (u.docChanged) {
        let long = false;
        u.changes.iterChangedRanges((a, b, c, d) => { if (!long && u.state.doc.lineAt(c).length > 5000) long = true; });
        if (long) { this.decorations = this.decorations.map(u.changes); if (!this.timer) this.timer = setTimeout(() => { this.timer = 0; this.decorations = this.build(this.view); this.view.dispatch({}); }, 250); return; } // (at most each 250 ms while typing goes on: after a pause only, a new word stayed unisolated)
      }
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }
    destroy() { clearTimeout(this.timer); }
    build(view) {
      const marks = [], doc = view.state.doc;
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to;) {
          const line = doc.lineAt(pos); pos = line.to + 1;
          const t = line.text;
          if (t.length > 200000 || !RTL.test(t)) continue; // (a 12,000-char line was left unisolated, value drawn first)
          const spans = atoms(t);
          for (const [a, b] of spans) if (b > a) marks.push(ISO.range(line.from + a, line.from + b));
        }
      }
      return Decoration.set(marks, true);
    }
  }, {
    // (outer: around a search match or a selection match, never split by one --
    // inside them the word was split and its letters reordered)
    provide: (pl) => { const get = (view) => { const v = view.plugin(pl); return v ? v.decorations : Decoration.none; }; return [EditorView.outerDecorations.of(get), EditorView.bidiIsolatedRanges.of(get)]; },
  });
  // (the hidden characters the editor's own marking leaves out -- U+180E,
  // U+2060-2064, the isolates' U+2068, U+202A-202C, the Hangul fillers: keys
  // that looked the same as plain ones -- marked by code point as the
  // read-only view does; its own: the rest)
  const EXTRA_HID = new RegExp(`[\\u034f\\u115f\\u1160\\u17b4\\u17b5\\u180e\\u202a-\\u202c\\u2060-\\u2065\\u2068\\u206a-\\u206f\\u3164\\uffa0]|${TAG_CHARS}`, 'g');
  // (each drawn in place of its character, as the editor's own special
  // characters are: as a mark around it -- its label in a box of no text --
  // the caret before it was drawn after the label, one arrow press moved
  // nothing seen. The editor's WidgetType is not in the bundle's exports:
  // its members, as it has them -- vendor/codemirror.mjs, WidgetType)
  class HidWidget {
    constructor(u) { this.u = u; }
    eq(o) { return o.u === this.u; }
    compare(o) { return this === o || (this.constructor === o.constructor && this.eq(o)); }
    toDOM() { const s = document.createElement('span'); s.className = 'code-hid'; s.dataset.u = this.u; s.title = 'U+' + this.u; return s; }
    updateDOM() { return false; }
    get estimatedHeight() { return -1; }
    get lineBreaks() { return 0; }
    ignoreEvent() { return false; }
    coordsAt() { return null; }
    get isHidden() { return false; }
    get editable() { return false; }
    destroy() {}
  }
  const hidDeco = Object.create(null);
  const hidOf = (u) => hidDeco[u] || (hidDeco[u] = Decoration.replace({ widget: new HidWidget(u) }));
  const hidMarks = ViewPlugin.fromClass(class {
    constructor(view) { this.cover = [0, -1]; this.decorations = this.build(view); }
    // (built for the viewport and as much again each side, built again only
    // once the viewport leaves that: built at each scroll step, every marked
    // line was drawn again -- 120,000 such lines scrolled at 2 frames a step)
    update(u) {
      if (u.docChanged) { this.cover = [0, -1]; this.decorations = this.build(u.view); return; }
      if (u.viewportChanged) { const { from, to } = u.view.viewport; if (from < this.cover[0] || to > this.cover[1]) this.decorations = this.build(u.view); }
    }
    build(view) {
      const marks = [], doc = view.state.doc, { from: vf, to: vt } = view.viewport, w = vt - vf;
      const from = Math.max(0, vf - w), to = Math.min(doc.length, vt + w);
      this.cover = [from, to];
      {
        const t = doc.sliceString(from, to);
        for (const m of t.matchAll(EXTRA_HID)) {
          if (marks.length >= 6000) { this.cover = [vf, vt]; break; } // (three screens' worth: past it, the viewport alone kept)
          marks.push(hidOf(m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')).range(from + m.index, from + m.index + m[0].length));
        }
      }
      return Decoration.set(marks, true);
    }
  }, { decorations: (v) => v.decorations });
  // YAML's grammar tags every plain scalar alike (content): a number, a
  // true/false/null/~ and text are told apart here, as the read-only view does
  const yamlScalars = ViewPlugin.fromClass(class {
    constructor(view) { this.decorations = this.build(view); }
    update(u) { if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view); }
    build(view) {
      const marks = [], v11 = yamlIs11(view.state.doc.sliceString(0, 4096)); // (as the read-only view colours a 1.1 text)
      for (const { from, to } of view.visibleRanges) {
        syntaxTree(view.state).iterate({ from, to, enter: (n) => {
          // (a block scalar's lines are text; a key is the grammar's own)
          if (n.name === 'BlockLiteralContent') { if (n.to > n.from) marks.push(Decoration.mark({ class: 'tk-str' }).range(n.from, n.to)); return; }
          if (n.name !== 'Literal' || (n.node.parent && n.node.parent.name === 'Key')) return;
          marks.push(Decoration.mark({ class: yamlScalarClass(view.state.doc.sliceString(n.from, n.to), v11) }).range(n.from, n.to));
        } });
      }
      return Decoration.set(marks, true);
    }
  }, { decorations: (v) => v.decorations });
// (a text with a line past LONG_LINE: no language -- its parser read the
// whole huge line again on every key, 180-360 ms a keystroke, and parsed in
// the background for seconds after a load; it is the read-only view's
// highlighting that a reader sees past 10,000 chars anyway)
  const LONG_LINE = 50000;
  // (and past 2 MiB: its JSON parser cost each key 100 ms on 10 MB -- 16 ms with none)
  const HIGHLIGHT_MAX = 2 * 1048576;
  const isPlain = (t) => t.length > HIGHLIGHT_MAX || (t.length > LONG_LINE && hasLongLine(t));
  let plain = false, plainTimer = 0;
  // (CodeMirror's own bracket matcher counts its 10,000 characters by whole lines: the caret beside a bracket of a one-line
  // text -- where a document opens -- it read all of it, up to three times, 100 ms a key at 5 MB and 1.9 s at 100 MB. In a
  // plain text it is given no bracket to look for, and this one, the same but for its reach by characters, marks them)
  const BRACKETS = '()[]{}', BRACKET_SCAN = 10000;
  const bracketFacet = (() => { try { const s = EditorState.create({ extensions: basicSetup }); for (const e of basicSetup) { const f = Array.isArray(e) && e[0] && e[0].facet, v = f && s.facet(f); if (v && v.maxScanDistance && v.brackets === BRACKETS) return f; } } catch { /* (another build of it: as it was) */ } return null; })();
  const bracketAt = (s, pos, dir) => { // (the bracket before pos, dir -1, or after it, 1, and its other one)
    const n = s.doc.length; if (dir < 0 ? pos < 1 : pos >= n) return null;
    const own = BRACKETS.indexOf(dir < 0 ? s.sliceDoc(pos - 1, pos) : s.sliceDoc(pos, pos + 1)); if (own < 0 || (own % 2 === 0) !== (dir > 0)) return null;
    const from = dir < 0 ? Math.max(0, pos - BRACKET_SCAN) : pos, text = s.sliceDoc(from, dir < 0 ? pos : Math.min(n, pos + BRACKET_SCAN)), at = dir < 0 ? text.length - 1 : 0;
    for (let i = at, depth = 0; i >= 0 && i < text.length; i += dir) {
      const b = BRACKETS.indexOf(text[i]); if (b < 0) continue;
      if ((b % 2 === 0) === (dir > 0)) depth++; else if (--depth === 0) return { ok: b >> 1 === own >> 1, at: [from + at, from + i].sort((x, y) => x - y) };
    }
    return (dir < 0 ? from === 0 : from + text.length === n) ? { ok: false, at: [from + at] } : null; // (none to the text's end: marked so; past the reach: not known)
  };
  const bracketMarks = (s) => {
    const out = [];
    for (const r of s.selection.ranges) { if (!r.empty) continue; const p = r.head, m = bracketAt(s, p, -1) || (p > 0 && bracketAt(s, p - 1, 1)) || bracketAt(s, p, 1) || bracketAt(s, p + 1, -1); if (m) for (const a of m.at) out.push(Decoration.mark({ class: m.ok ? 'cm-matchingBracket' : 'cm-nonmatchingBracket' }).range(a, a + 1)); }
    return Decoration.set(out, true);
  };
  const plainBrackets = !bracketFacet ? [] : [bracketFacet.of({ brackets: [] }), /* (none: a U+FFFF of the text was one of '\uffff\uffff', marked as wrong) */ ViewPlugin.fromClass(class {
    constructor(v) { this.decorations = bracketMarks(v.state); this.late = false; }
    update(u) { if (!u.docChanged && !u.selectionSet && !this.late) return; this.late = u.view.composing; this.decorations = this.late ? this.decorations.map(u.changes) : bracketMarks(u.state); }
  }, { decorations: (p) => p.decorations })];
  // (a Format or Minify of a document past BIG_STEP: not an undo step of the
  // editor's -- each held the whole text twice, 9.5 MB formatted 100 times
  // grew the heap to 2.9 GB -- but this one slot: the text before the last,
  // which Undo puts back once the editor's own steps are used up)
  const BIG_STEP = 1048576;
  // (a few steps back, each the whole state: one slot, an 18 MB Format after a
  // Minify left the typing before both out of reach -- up to 3, and past the
  // first no more than 32M characters kept in all: three 18 MB texts held 426 MB)
  const BIG_KEEP = 3, BIG_KEEP_CHARS = 32 * 1048576;
  let bigUndo = [], bigRedo = [];
  // (the editor's own redo steps counted -- undos less redos since its last edit --
  // and, in a state put back, how many it held when kept: those are a branch
  // the big step left behind, Z typed and undone before a Minify -- redone, the
  // big redo after them would drop Z)
  let redoN = 0, redoFloor = 0;
  const hasLongLine = (t) => { for (let i = 0; i < t.length;) { const j = t.indexOf('\n', i); const e = j < 0 ? t.length : j; if (e - i > LONG_LINE) return true; i = e + 1; } return false; };
  const langExt = () => (plain ? plainBrackets : language === 'yaml' ? [yaml(), yamlScalars] : json());
  const label = () => EditorView.contentAttributes.of({ 'aria-label': (language === 'yaml' ? 'YAML' : 'JSON') + ' source editor', spellcheck: 'false' });
  const labelC = new Compartment();
  // read-only while a text goes in over the current one (Format's undoable
  // setText, replaceRange): typing then would be replaced, unrecorded, when
  // the split lands -- the page holds it off for that long instead
  const lockC = new Compartment();
  // (readOnly only: editable false would take the focus from the editor, and
  // the typing after a Format would go elsewhere)
  const locked = [EditorState.readOnly.of(true)];
  let composeAt = -1, composeLen = 0;
  let stepSels = []; // (the texts Undo and Redo went to, and the selection each had)
  let moved = false, wasMoved = false; // (the selection moved since the last change; as it was at this one)
  const noStep = () => view.state.update({}).constructor.addToHistory.of(false); // (Transaction, which the vendored file does not export)
  let putBack = null; // (what the paste or drop under way brings, as it was marked here)
  let spotAt = -1; // (valueSpot's caret, until it moves or the text changes)
  const lock = (on) => { held = on ? held || [] : null; view.dispatch({ effects: lockC.reconfigure(on ? locked : []) }); };
  // (what is typed, pasted or erased while it is locked -- a fifth of a second and more on a few MB -- put in once the
  // text is: up to 36 keys after a Format were lost, unsaid)
  let held = null;
  const typeHeld = (ops) => {
    for (const s of ops || []) {
      const sel = view.state.selection.main;
      if (s !== null) { view.dispatch(view.state.replaceSelection(s), { userEvent: 'input.type', scrollIntoView: true }); continue; }
      if (sel.empty && !sel.from) continue;
      const from = !sel.empty ? sel.from : sel.from - (/[\ud800-\udbff][\udc00-\udfff]$/.test(view.state.doc.sliceString(Math.max(0, sel.from - 2), sel.from)) ? 2 : 1);
      view.dispatch({ changes: { from, to: sel.to }, userEvent: 'delete.backward', scrollIntoView: true });
    }
  };
  // (made once for the page: each editor made its own -- a theme and a highlight
  // style each a new set of CSS classes, never removed: 56 rules each Edit on)
  look ??= [
    // the read-only view's look, from the page's CSS variables, so the editor
    // follows the theme (CodeMirror's defaults are light-only: a white gutter
    // and dark-on-light tokens on the dark page)
    syntaxHighlighting(HighlightStyle.define([
      { tag: t.propertyName, color: 'var(--tk-key)' },
      { tag: t.string, color: 'var(--tk-str)' },
      { tag: t.number, color: 'var(--tk-num)' },
      { tag: [t.bool, t.null], color: 'var(--tk-lit)' },
      { tag: [t.punctuation, t.separator, t.brace, t.squareBracket], color: 'var(--tk-punc)' },
      // (YAML's comments, anchors, aliases and tags)
      { tag: [t.comment, t.lineComment], color: 'var(--tk-punc)', fontStyle: 'italic' },
      { tag: [t.labelName, t.meta, t.typeName], color: 'var(--tk-punc)' },
    ])),
    EditorView.theme({
      '&': { fontSize: '13px', height: '100%', color: 'var(--fg)', backgroundColor: 'var(--bg)' },
      '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', overflow: 'auto' },
      '&.cm-focused': { outline: '2px solid var(--accent)', outlineOffset: '-2px' }, // (none: the focus showed as a caret alone)
      '&.cm-focused .cm-activeLine': { boxShadow: 'inset 3px 0 0 var(--accent)' },
      '.cm-gutters': { backgroundColor: 'var(--bg)', color: 'var(--muted)', borderRight: '1px solid var(--line)' },
      '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--cm-active)' },
      '.cm-content': { caretColor: 'var(--fg)' },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--fg)' },
      '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--cm-sel)' }, // (css/style.css: by theme)
      '.cm-panels': { backgroundColor: 'var(--pane)', color: 'var(--fg)' },
      // (the find bar's fields and buttons in the page's colours: CodeMirror's
      // own were light grey under light text in the dark theme, 1.07-1.21:1;
      // the inputs' --edge border, as the page's own: --line was 1.26:1)
      '.cm-textfield': { backgroundColor: 'var(--bg)', color: 'var(--fg)', border: '1px solid var(--edge)', borderRadius: '4px' },
      '.cm-button': { backgroundImage: 'none', backgroundColor: 'var(--fill)', color: 'var(--fg)', border: '1px solid var(--edge)', borderRadius: '4px' },
      '.cm-panel.cm-search label, .cm-panel.cm-search [name=close]': { color: 'var(--fg)' },
      // (CodeMirror's 70% and 80% sizes: 9 px buttons, an 8x20 px close)
      // (12px on a phone: at 13 its fields wrapped to nine rows, 159 of 278 px)
      // (paddingRight: the ×, 28 px wide and 4 from the edge, is laid over the box: where a row ended there it covered the
      // end of "previous", "all" or "by word" -- at 768, 860 and 1366 px, at every fourth width -- and a click there closed the box)
      '.cm-panel.cm-search': { fontSize: 'clamp(12px, 3.3vw, 13px)', paddingRight: '32px' }, '.cm-panel.cm-search .cm-button, .cm-panel.cm-search .cm-textfield, .cm-panel.cm-search label': { fontSize: 'clamp(12px, 3.3vw, 13px)', margin: '2px 3px' },
      // (go to line, Ctrl+Alt+G: its box in 7 px text, 16 px high)
      '.cm-dialog': { fontSize: 'clamp(12px, 3.3vw, 13px)' }, '.cm-dialog label, .cm-dialog .cm-button, .cm-dialog .cm-textfield': { fontSize: 'clamp(12px, 3.3vw, 13px)' }, '.cm-dialog .cm-button, .cm-dialog .cm-textfield': { minHeight: '24px' },
      '.cm-panel.cm-search [name=close]': { fontSize: '18px', minWidth: '28px', minHeight: '28px', lineHeight: '1' },
      // (matches by a light tint and an outline, the text its own colour on
      // it: orange on CodeMirror's green was 1.85:1, its other match 1.08:1
      // from the page)
      '.cm-searchMatch': { backgroundColor: 'color-mix(in srgb, var(--accent) 6%, transparent)', outline: '1px solid var(--accent)' },
      '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'color-mix(in srgb, var(--accent) 9%, transparent)', outline: '2px solid var(--accent)' },
      '.cm-selectionMatch': { backgroundColor: 'transparent', outline: '1px dashed var(--muted)' },
      '.cm-tooltip': { backgroundColor: 'var(--pane)', color: 'var(--fg)', border: '1px solid var(--line)' },
      '.cm-foldPlaceholder': { backgroundColor: 'var(--fill)', color: 'var(--muted)', border: '1px solid var(--line)' },
    }),
  ];
  const extensions = () => [
    // (Ctrl+Z past the editor's own history: the page's -- a document a jq
    // Replace put in place of another comes back; the editor's binding took
    // the key whether it undid anything or not)
    ...(keymap ? [keymap.of([{ key: 'Mod-z', run: (v) => undo(v) || undoBig() || (opts.onUndoPast ? opts.onUndoPast() : false) }])] : []),
    // (the page's keys, before basicSetup's: Ctrl+Shift+M opened its lint
    // panel, not Minify; Ctrl+Shift+Z redid on Linux and Mac only -- Windows
    // had Ctrl+Y alone, the help saying Ctrl+Shift+Z)
    ...(keymap ? [keymap.of([{ key: 'Mod-Shift-z', run: (v) => redoAll(v) || (opts.onRedoPast ? opts.onRedoPast() : false) }, { key: 'Mod-y', run: (v) => redoAll(v) || (opts.onRedoPast ? opts.onRedoPast() : false) }, /* (past the editor's: the page's word -- a Replace undone said nothing) */ ...(opts.onMinify ? [{ key: 'Mod-Shift-m', run: () => (opts.onMinify(), true) }] : [])])] : []),
    // (carets on several lines: CodeMirror keeps in mind the closing quotes it put in on the main one's line alone, so the quote typed at
    // the end of each string went in beside them -- "x" typed at three carets was "x"" at each. Typed over, where every caret has one next)
    EditorView.inputHandler.of((v, from, to, s) => {
      const st = v.state, m = st.selection.main, rs = st.selection.ranges, C = st.selection.constructor; // (C: EditorSelection, not exported)
      if ((s !== '"' && s !== "'") || rs.length < 2 || st.readOnly || v.composing || from !== m.from || to !== m.to) return false;
      // (not after a backslash: \\" is typed into the text, the closing one stays)
      if (!rs.every((r) => r.empty && st.sliceDoc(r.head, r.head + 1) === s && !(s === '"' && /(?:^|[^\\])(?:\\\\)*\\$/.test(st.sliceDoc(Math.max(0, r.head - 64), r.head))) && closesHere(syntaxTree(st), r.head, st.sliceDoc.bind(st)))) return false;
      v.dispatch(st.update(st.changeByRange((r) => ({ changes: { from: r.head, to: r.head + 1, insert: s }, range: C.cursor(r.head + 1) })), { scrollIntoView: true, userEvent: 'input.type' }));
      return true;
    }),
    basicSetup,
    // (JSON has no comments to put in: the key went on to GTK, which marks everything -- the next letter replaced the document)
    ...(keymap ? [keymap.of([{ key: 'Mod-/', run: () => true }])] : []),
    lang.of(langExt()),
    labelC.of(label()),
    lockC.of([]),
    EditorView.clipboardInputFilter.of((text) => { const s = putBack; putBack = null; return s ?? text; }), // (putBack: see nulOut)
    lintGutter(),
    // (Replace all as one change, from the first match to the last, where that is less work: each change copies the line it is
    // in, so 95,888 in the one line of a 5 MB text froze the page for minutes. Not a few on short lines, far apart: the text between is copied)
    // (and any edit at many carets, once it would copy 1 GB: a key at 999 of them in the one line of a 9 MB text took 4 s, its Undo as
    // long. Not below that: each of its Undo steps holds the line, 18 MB of that text, and 100 edits at 30 carets took 2 GB. Not a composition: its text is the browser's)
    EditorState.transactionFilter.of((tr) => {
      if (!tr.docChanged) return tr;
      const T = tr.constructor, ev = tr.annotation(T.userEvent), all = tr.isUserEvent('input.replace.all'), most = all ? 2e7 : 1e9; // (T: Transaction, not exported)
      if (!all && (!ev || tr.startState.selection.ranges.length < 2 || tr.isUserEvent('input.type.compose'))) return tr;
      // (one for each line, not one for all: the folds between are gone with that, and the view, its top line inside it, went to the first match)
      const doc = tr.startState.doc, lines = []; let n = 0, copied = 0, l = null;
      tr.changes.iterChanges((a) => { n++; if (copied < most) copied += doc.lineAt(a).length; }); if (n < 2 || (copied < most && !(all && n >= 20000))) return tr;
      tr.changes.iterChanges((a, b, c, d, ins) => { if (l && a <= l.end) l.out.push(doc.sliceString(l.to, a)); else lines.push(l = { from: a, to: b, end: -1, out: [] }); l.out.push(ins.toString()); l.to = b; if (b > l.end) l.end = doc.lineAt(b).to; });
      return { changes: lines.map((x) => ({ from: x.from, to: x.to, insert: x.out.join('') })), selection: tr.newSelection, effects: tr.effects, scrollIntoView: tr.scrollIntoView, userEvent: ev };
    }),
    bidiIso,
    hidMarks,
    // (the caret of a picked YAML value that is not there -- "key:", "-": see valueSpot. What is typed or pasted is the value,
    // parted from the colon: "f:5" was a text; a cut takes nothing, it took the line and all beside it)
    EditorState.transactionFilter.of((tr) => {
      if (spotAt < 0 || !tr.docChanged || !tr.isUserEvent('input')) return tr;
      if (tr.isUserEvent('input.type.compose')) { composeAt = spotAt; composeLen = tr.startState.doc.length; return tr; } // (parted once the composition is over)
      let put = null, n = 0; tr.changes.iterChanges((from, to, a, b, ins) => { n++; if (from === spotAt && to === from) put = ins.toString(); });
      if (n !== 1 || !put || /^\s/.test(put)) return tr;
      return /\S/.test(tr.startState.sliceDoc(Math.max(0, spotAt - 1), spotAt)) ? [tr, { changes: { from: spotAt, insert: ' ' }, sequential: true }] : tr;
    }),
    EditorView.domEventHandlers({ cut: (e) => { if (spotAt < 0) return false; e.preventDefault(); return true; } }),
    EditorView.updateListener.of((u) => {
      // (Chrome on Android: for a second after a mark's end moved CodeMirror leaves the browser's caret alone, for the handles.
      // Typed in within that second, a "," and the "]" after it, one coloured piece, were split by the quotes typed between them, the
      // browser's caret went to that piece's end and was read back as the person's: [1] and ,"Jo" typed became [1,""]Jo". A change of the
      // text ends that second, or new colours and underlines: the browser's caret goes where the editor's is. inputState is not CodeMirror's API: tests/vendored.test.mjs)
      // (a mark too: an underline come beside one just made split its text, the browser's mark drifted and was read back -- "was" marked by
      // a double tap was a caret elsewhere 0.1 s later. And a mark that itself takes a colour away, of the brackets beside the caret, or
      // puts one on: asked where the browser's went. It is set again only where it is not the editor's any more)
      const own = u.view.inputState, astray = () => { try { const s = getSelection(), m = u.state.selection.main, at = u.view.contentDOM; return at.contains(s.anchorNode) && at.contains(s.focusNode) && (u.view.posAtDOM(s.anchorNode, s.anchorOffset) !== m.anchor || u.view.posAtDOM(s.focusNode, s.focusOffset) !== m.head); } catch { return false; } };
      if (own && own.androidSelection > -1 && own.endAndroidSelection && (u.docChanged || u.transactions.some((tr) => tr.effects.length) || (u.selectionSet && astray()))) own.endAndroidSelection();
      if (u.docChanged) { wasMoved = moved; moved = false; } else if (u.selectionSet) moved = true;
      // (what is typed goes in through the browser, which keeps the pieces of the page it replaced for an Undo of its own -- 1,000
      // steps of it in Chromium -- and with each CodeMirror's text of it, a window on the whole line: 5.2 MB for each place typed at in
      // a one-line text of 5 MB. Those drawn are given strings of their own. cmTile is not CodeMirror's API: without it, as it was)
      // (only with a long line on the screen: 165,000 short ones in a wide window took 15 ms more at each change)
      if ((u.docChanged || u.viewportChanged) && u.view.viewportLineBlocks.some((b) => b.length > 2e4)) for (const w = document.createTreeWalker(u.view.contentDOM, 4 /* text */); w.nextNode();) { const tile = w.currentNode.cmTile; if (tile && typeof tile.text === 'string' && tile.ownText !== tile.text) tile.ownText = tile.text = ownString(tile.text); }
      if (u.docChanged || u.selectionSet) spotAt = -1;
      for (const tr of u.transactions) { if (tr.isUserEvent('select.search')) finds++; for (const e of tr.effects) if (e.value && typeof e.value.search === 'string' && 'wholeWord' in e.value) mendRegexp(query = e.value); } // (see finds, below)
      if (replacedAll && u.state.doc.length === replacedFrom.length && u.state.sliceDoc(replacedFrom.at, replacedFrom.at + replacedFrom.was.length) === replacedFrom.was && u.transactions.some((tr) => tr.isUserEvent('undo'))) { if (opts.onFind) opts.onFind(null, replacedAll); replacedAll = ''; } // (undone: "2 matches replaced" stood over the text put back; not at the Undo of what was typed after it)
      // (Replace all: how many, on the screen too -- CodeMirror tells a screen reader alone, and the places may be out of view)
      for (const tr of u.transactions) if (tr.isUserEvent('input.replace.all')) for (const e of tr.effects) { const n = typeof e.value === 'string' && /\d+/.exec(e.value); if (n) replacedFrom = beforeReplace(tr), say(replacedAll = `${Number(n[0]).toLocaleString('en-US')} match${n[0] === '1' ? '' : 'es'} replaced`, ''); /* (not "replaced …" first: the page hides such a toast at the next edit, this one) */ }
      // (plain, and edited: the long line may be gone -- an undo of a Minify --
      // asked again after a pause; it stayed plain until the next load)
      // (and highlighted, grown past the cap -- a paste, an undo of a delete --
      // made plain at once: 8 MB pasted into a 1.9 MB text stayed highlighted,
      // 116 ms a key; a long line pasted, asked after the same pause)
      const recheck = () => { const t = view.state.doc.toString(); const p = isPlain(t); if (p !== plain) { plain = p; view.dispatch({ effects: lang.reconfigure(langExt()) }); } };
      if (u.docChanged && !plain && u.state.doc.length > HIGHLIGHT_MAX) { clearTimeout(plainTimer); plainTimer = setTimeout(recheck, 0); }
      else if (u.docChanged && (plain || u.state.doc.length > LONG_LINE)) { clearTimeout(plainTimer); plainTimer = setTimeout(recheck, 500); }
      // (the caret moved by a click or a key: the page selects the node there)
      // (onMove: while a text goes in too -- a click then was undone by a Repair selecting its node after)
      // (the editor's go to line has no user event: a selection with an effect beside it, which the page's own never has)
      if (!u.docChanged && u.selectionSet && u.transactions.some((tr) => tr.selection && (tr.isUserEvent('select') || tr.effects.length))) { if (opts.onMove) opts.onMove(); if (!suppress && opts.onCaret) opts.onCaret(); }
      // (an Undo after a Redo: the history guesses the selection from before the change by mapping it back through it -- a Format's,
      // the whole text one change: a node picked became all of the document, and the next key replaced it. What it was the
      // first time is kept instead, by text; outside the history, or it is the step's own from then on)
      if (u.docChanged && !suppress && u.transactions.length === 1 && (u.transactions[0].isUserEvent('undo') || u.transactions[0].isUserEvent('redo'))) {
        let wide = 0; u.changes.iterChangedRanges((a, b, c, d) => { wide = Math.max(wide, b - a, d - c, b > a && d > c ? 2 : 0); });
        if (wide > 1) {
          // (the text it leaves, too: a Redo's selection was guessed the same way -- a node typed over, Undo, Redo, and what
          // was typed was selected, for the next key to replace. Not one moved since: the history has that one. n: how many
          // Redos are ahead there, so of two like texts -- a cut pasted back -- each has its own; null once edited, not known)
          const n = u.transactions[0].isUserEvent('undo') ? redoN + 1 : Math.max(0, redoN - 1), find = (d, k) => stepSels.findIndex((s) => (s.n === null || s.n === k) && s.doc.length === d.length && s.doc.eq(d));
          if (!wasMoved && find(u.startState.doc, redoN) < 0) stepSels.push({ doc: u.startState.doc, sel: u.startState.selection, n: redoN });
          const doc = u.state.doc, i = find(doc, n), was = i >= 0 ? stepSels.splice(i, 1)[0].sel : null, sel = was || u.state.selection;
          stepSels.push({ doc, sel, n }); while (stepSels.length > 1 && (stepSels.length > 12 || stepSels.reduce((m, s) => m + s.doc.length, 0) > BIG_KEEP_CHARS)) stepSels.shift();
          if (was && !was.eq(u.state.selection)) { u.view.dispatch({ selection: was, scrollIntoView: true, annotations: noStep() }); moved = false; }
        }
      }
      else if (u.docChanged) { const d0 = u.startState.doc; stepSels = stepSels.filter((s) => (s.n === null || s.n > redoN) && (s.doc.length !== d0.length || !s.doc.eq(d0)) && (s.doc.length !== u.state.doc.length || !s.doc.eq(u.state.doc))); for (const s of stepSels) s.n = null; } // (a new step from that text: its own selection; the one it makes too -- a word cut and pasted back was selected by the next Redo)
      if (!u.docChanged || suppress) return;
      // (its Undo, Redo and replace take the caret to another node: the bar and the tree stayed on the one clicked last)
      if (opts.onStep && u.transactions.some((tr) => tr.selection && (tr.isUserEvent('undo') || tr.isUserEvent('redo') || tr.isUserEvent('input.replace')))) opts.onStep();
      // (typed, pasted, erased: a new key put in after the selected node left the bar, and Copy path, on that one)
      else if (opts.onTyped && u.transactions.some((tr) => tr.isUserEvent('input') || tr.isUserEvent('delete') || tr.isUserEvent('move'))) opts.onTyped();
      // (an edit after an Undo: no Redo, as the editor's own -- but not the editor's
      // own undo or redo: undoing the typing in a state put back emptied it, the
      // Minify and the Format after it no longer redone)
      if (u.transactions.some((tr) => tr.isUserEvent('redo'))) redoN = Math.max(0, redoN - 1);
      else if (u.transactions.some((tr) => tr.isUserEvent('undo'))) redoN++;
      else { bigRedo = []; redoN = 0; redoFloor = 0; }
      pending = pending ? pending.compose(u.changes) : u.changes;
      // (not mid-composition: an IME's uncommitted "にほ" was parsed; at its end, once)
      // (looked for too, not by its event alone: Chrome on Android composes every word, and CodeMirror's EditContext there takes
      // the event -- a word typed last was never read again: "valid" over a broken text, the tree the old one)
      if (opts.onChange) { if (u.view.composing) { if (!composeWaiting) setTimeout(composeOver, 300); composeWaiting = true; } else opts.onChange(); }
    }),
    ...look,
  ];
  let query = null, finds = 0, nothing = null, replacedAll = '', replacedFrom = null; // (the find box's search as last set, how many times it found something, the last it found nothing of, and Replace all's count as said, with the text before it: its length and its first match that became another -- "foo" to "bar" leaves the length)
  const beforeReplace = (tr) => { let at = 0, was = ''; tr.changes.iterChanges((a, b, c, d, ins) => { if (was) return; const w = tr.startState.sliceDoc(a, b); if (w !== ins.toString()) { at = a; was = w; } }); return { length: tr.startState.doc.length, at, was }; };
  const composeOver = () => { if (!composeWaiting || ended.signal.aborted) return; if (view.composing) { setTimeout(composeOver, 300); return; } composeWaiting = false; if (opts.onChange) opts.onChange(); };
  const view = new EditorView({ parent: container, state: EditorState.create({ doc: '', extensions: extensions() }) });
  // (Caps Lock on: with Shift the key is "z", which CodeMirror reads as Ctrl+Z -- one more Undo for a Redo -- and "m" as its
  // own Ctrl+M: Tab's focus mode turned, nothing minified, unsaid)
  view.contentDOM.addEventListener('keydown', (e) => {
    if (IS_MAC || !e.ctrlKey || !e.shiftKey || e.altKey || e.metaKey || e.isComposing || !(e.key === 'z' || (e.key === 'm' && opts.onMinify))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === 'm') opts.onMinify(); else if (!redoAll(view) && opts.onRedoPast) opts.onRedoPast();
  }, true);
  // (Find next with nothing to find reads the whole text at each press -- 1 s on 9 MB -- and F3 or Enter held, or pressed again,
  // froze the page a second for each: a search that took a while and found nothing is not run again for the same words and text)
  // (its keys are the text's and the box's alone: not those in "Go to line", nor Ctrl+F3)
  const inFind = (e) => view.contentDOM.contains(e.target) || !!e.target.closest('.cm-search'), box = () => view.dom.querySelector('.cm-search');
  // (the box's words as they stand in it -- pasted by the menu, or Enter pressed before the last key was up, they are not the search's
  // yet: "no match" was said of the words before. And a box just opened has its search from the mark, told to nobody: set anew, by a change)
  const asked = () => { const b = box(); if (!b) return; const f = (n) => { const el = b.querySelector(`[name=${n}]`); el.dispatchEvent(new Event('change')); return el; }; if (f('search').value !== (query ? query.search : null)) for (let i = 0; i < 2; i++) { const c = b.querySelector('[name=case]'); c.checked = !c.checked; f('case'); } };
  const findKey = (e) => !e.isComposing && !e.altKey && inFind(e) && ((e.key === 'F3' && !e.ctrlKey && !e.metaKey) || (e.key === 'Enter' && e.target.name === 'search' && !!e.target.closest('.cm-search')) || (modKey(e) && keyLetter(e) === 'g'));
  // (Ctrl+F on marked text puts it in the box, where "\n" "\t" "\\" stand for a line break, a tab, a backslash -- and, with regexp on,
  // "(" for a group: a JSON escape or a Windows path marked in the text was "no match" in it. Written so that it finds itself)
  view.dom.addEventListener('keydown', (e) => {
    const b = box(), m = view.state.selection.main; if (!b || m.empty || m.to - m.from > 100 || !modKey(e) || e.altKey || e.shiftKey || keyLetter(e) !== 'f' || !view.contentDOM.contains(e.target)) return;
    const f = b.querySelector('[name=search]'), s = view.state.sliceDoc(m.from, m.to); if (f.value !== s.replace(/\n/g, '\\n')) return;
    const q = findText(s, b.querySelector('[name=re]').checked);
    if (q !== f.value) { f.value = q; f.dispatchEvent(new Event('change')); f.select(); }
  });
  const findButton = (e) => !!e.target.closest('.cm-search button[name=next], .cm-search button[name=prev]');
  // (and nothing said so: the box stood there as after a match. Nor that more than 1,000 are not selected at once)
  // (gone at the next key or press here: "no match" stood seconds over the match found next. Not a count, heard '')
  let said = null;
  const say = (m, heard) => { said = heard === '' ? null : m; if (opts.onFind) opts.onFind(m, heard); };
  for (const type of ['keydown', 'click']) view.dom.addEventListener(type, (e) => { if (said === null || e.repeat || /^(Shift|Control|Alt|Meta|AltGraph)$/.test(e.key)) return; const m = said; said = null; if (opts.onFind) opts.onFind(null, m); }, true);
  const sayNone = () => { if (!query || !query.search) return; const q = query.search.length > 40 ? query.search.slice(0, 40).replace(/[\ud800-\udbff]$/, '') + '…' : query.search; say(query.valid === false ? `“${q}” is not a regular expression — correct it, or clear “regexp”` : `no match for “${q}”`); }; // (one that cannot be read: every button did nothing, unsaid)
  for (const [type, is] of [['keydown', findKey], ['click', findButton]]) {
    let at = 0, had = 0, was = null, open = false;
    view.dom.addEventListener(type, (e) => {
      at = 0; if (!is(e)) return; asked(); open = !!box();
      const s = view.state.selection;
      if (nothing && query && nothing.query === query && nothing.doc === view.state.doc && (!nothing.only || nothing.only.eq(s))) { e.preventDefault(); e.stopImmediatePropagation(); if (nothing.only) view.dispatch({ selection: s, scrollIntoView: true }); else if (!e.repeat) sayNone(); return; }
      at = performance.now(); had = finds; was = s;
    }, true);
    // (only: the one match there is, marked already: the next one is itself, all the text read again to say so)
    view.dom.addEventListener(type, (e) => {
      // (a regexp's match the caret is in is not found, by the next or the previous: "no match" was said of it, and kept for every other caret)
      if (at && finds === had && query && query.regexp && query.valid && !query.getCursor(view.state).next().done) at = 0;
      if (!open && box()) at = 0; // (the key opened the box, in another document's text: nothing was looked for)
      if (at && finds === had && !e.repeat) sayNone(); if (at && performance.now() - at > 50 && (finds === had || view.state.selection.eq(was))) nothing = { query, doc: view.state.doc, only: finds === had ? null : was }; at = 0; });
  }
  for (const type of ['keydown', 'click']) {
    let had = -1, doc = null, sel = null, l = false, name = '';
    view.dom.addEventListener(type, (e) => {
      replacing = !!e.target.closest('.cm-search') && (type === 'click' ? !!e.target.closest('button[name=replace]') : e.key === 'Enter' && e.target.name === 'replace');
      had = -1; if (e.repeat || e.isComposing) return;
      l = type === 'keydown' && modKey(e) && e.shiftKey && !e.altKey && keyLetter(e) === 'l' && view.state.selection.ranges.length === 1 && !view.state.selection.main.empty && view.contentDOM.contains(e.target);
      // (Replace, and Enter in its field, too: with no match they did nothing, unsaid. Not Enter on the button: its click comes next)
      const b = type === 'click' ? e.target.closest('.cm-search button[name=select], .cm-search button[name=replaceAll], .cm-search button[name=replace]') : e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.name === 'replace' && !!e.target.closest('.cm-search'); name = b ? b.name || 'replace' : '';
      if (b) asked(); if (l || b) { had = finds; doc = view.state.doc; sel = view.state.selection; }
    }, true);
    view.dom.addEventListener(type, () => {
      if (had < 0 || finds !== had || view.state.doc !== doc || (/^replace/.test(name) && (view.state.readOnly || !view.state.selection.eq(sel)))) return; had = -1; // (Replace's first press marks the match)
      if (l || (name === 'select' && query && query.search && query.valid && !query.getCursor(view.state).next().done)) say('more than 1,000 places: too many to select at once — Replace all changes them all');
      else if (!(name === 'replace' && query && query.regexp && query.valid && !query.getCursor(view.state).next().done)) sayNone(); // (a regexp's match the caret is in: not found by Replace either, as by the next)
    });
  }
  // (Go to a line: a text that is no line number closed the box, the caret where it was, unsaid; kept open, to be corrected)
  for (const type of ['keydown', 'submit']) {
    view.dom.addEventListener(type, (e) => {
      const form = (type === 'submit' || (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT')) && e.target.closest('.cm-goto-line form'), box = form && form.elements.line;
      if (box && /^\s+\S|\S\s+$/.test(box.value)) box.value = box.value.trim(); // (pasted with a space: "“12 ” is not a line number" was said)
      if (!box || /^([+-])?(\d+)?(:\d+)?(%)?$/.test(box.value)) return;
      e.preventDefault(); e.stopImmediatePropagation(); box.select();
      say(`“${box.value.length > 40 ? box.value.slice(0, 40) + '…' : box.value}” is not a line number — type 12, or 12:5 for a column too`);
    }, true);
  }
  // (Fold and Unfold with nothing to fold, and in a plain text, which has no folding: nothing, unsaid. After CodeMirror's own
  // handler, which marks taken a key that did something; AltGr+[ is a letter typed)
  view.dom.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.repeat || e.isComposing || (e.keyCode !== 219 && e.keyCode !== 221) || !e.target.closest('.cm-content') || e.getModifierState('AltGraph')) return;
    const all = e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey, un = e.keyCode === 221;
    if (!all && !(IS_MAC ? e.metaKey && e.altKey && !e.ctrlKey : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey)) return;
    say(plain ? 'no folding in a text past 2 MB, or with a line past 50,000 characters' : un ? `nothing is folded${all ? '' : ' on the caret’s line'}` : `nothing to fold${all ? '' : ' on the caret’s line'}${view.state.doc.length > 1e5 ? ' — in a text past 100 KB, only what ends near the lines on screen folds' : ''}`);
  });
  // (its pane made shorter -- the Problems bar opened over it, a phone's keyboard --
  // the caret kept in view: typing went on below the pane, unseen)
  // (only a caret that was in view: scrolled away from it, the pane shrinking took
  // the reader back to it -- 4,000 px up)
  // (a layout of another script: Firefox and WebKit on Linux may give its letters no key code, by which CodeMirror finds the
  // Latin one -- Ctrl+Z undid nothing on a Russian layout, Ctrl+F opened the page's search: asked again by the key's place)
  // (its find box too: Ctrl+G there found nothing)
  view.dom.addEventListener('keydown', (e) => {
    const k = e.isTrusted && !e.isComposing && !e.altKey && (e.ctrlKey || e.metaKey) && !/^[\x21-\x7e]$/.test(e.key) ? keyLetter(e) : '';
    // (or another key's code: Firefox on an Arabic layout alone gives the sign the key has with Shift -- Ctrl+D, a "]" there, indented the line,
    // Ctrl+F the other way, Ctrl+Z undid nothing. Not a Latin letter's, which is its own)
    if (!/^[a-z]$/.test(k) || (e.keyCode && (e.keyCode === k.toUpperCase().charCodeAt(0) || e.keyCode === 229 || /\p{Script=Latin}/u.test(e.key)))) return;
    if (!e.target.dispatchEvent(new KeyboardEvent('keydown', { key: e.shiftKey ? k.toUpperCase() : k, code: e.code, keyCode: k.toUpperCase().charCodeAt(0), ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, repeat: e.repeat, bubbles: true, cancelable: true }))) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  // (disconnected on destroy: it held each old view -- 20 New cycles of a 2 MB document kept 45 MB)
  let resizeObs = null;
  if (typeof ResizeObserver === 'function') { let lastH = 0; resizeObs = new ResizeObserver(() => { const h = container.clientHeight; if (h < lastH && view.hasFocus) { const c = view.coordsAtPos(view.state.selection.main.head), top = view.scrollDOM.getBoundingClientRect().top; if (c && c.bottom > top && c.top < top + lastH) view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: 'nearest' }) }); } lastH = h; }); resizeObs.observe(container); }
  // (the browser's own Undo and Redo, by its menu -- the editor's binding stopped at its own history: a big Format, a
  // Replace not taken back, unsaid -- and by Ctrl+Z in a box with nothing left of its own to undo: the browser hands that
  // to the last text typed in on the page, and the document was undone from the search box, unseen)
  view.dom.addEventListener('beforeinput', (e) => {
    const back = e.inputType === 'historyUndo';
    if ((!back && e.inputType !== 'historyRedo') || !view.contentDOM.contains(e.target)) return;
    const a = document.activeElement, box = !!a && !view.contentDOM.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA');
    e.preventDefault(); e.stopImmediatePropagation();
    if (box) return;
    if (back) { if (!undo(view) && !undoBig() && opts.onUndoPast) opts.onUndoPast(); }
    else if (!redoAll(view) && opts.onRedoPast) opts.onRedoPast();
  }, true);
  // (WebKit on Linux: Shift+Delete with nothing marked cuts the line, then types the key's own U+007F in its place, unseen)
  view.dom.addEventListener('beforeinput', (e) => { if (e.inputType === 'insertText' && e.data === '\x7f' && view.contentDOM.contains(e.target)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  view.dom.addEventListener('beforeinput', (e) => {
    if (!held || !view.contentDOM.contains(e.target)) return;
    const s = e.inputType === 'insertText' ? e.data : /^insert(?:Paragraph|LineBreak)$/.test(e.inputType) ? '\n' : e.inputType === 'deleteContentBackward' ? null : undefined;
    if (s === undefined) { if (opts.onBusy) opts.onBusy(true); return; } // (one it cannot keep: said)
    e.preventDefault(); e.stopPropagation(); held.push(s);
  }, true);
  // (a text of several lines put in at once, no paste -- a phone keyboard's clipboard, dictation, a text expander: put in here.
  // Left to the browser, CodeMirror read it back from the lines drawn and lost the line break before the first of them,
  // two lines far above the caret run together, unseen)
  view.dom.addEventListener('beforeinput', (e) => {
    if (held || e.inputType !== 'insertText' || !e.cancelable || !/[\r\n]/.test(e.data || '') || view.state.readOnly || !view.contentDOM.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    view.dispatch(view.state.replaceSelection(e.data), { userEvent: 'input.type', scrollIntoView: true });
  }, true);
  // (Windows: Ctrl+Alt stands for AltGr. A German "[" folded everything and "\" indented the text anew, neither typed. On the
  // key a US keyboard has them on, they stay the commands)
  view.contentDOM.addEventListener('keydown', (e) => { const at = { '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash' }[e.key]; if (at && e.ctrlKey && e.altKey && e.code !== at && /Win/.test(navigator.platform || '')) e.stopImmediatePropagation(); }, true);
  // (a NUL cut or copied here goes out as U+FFFD -- main.js: WebKit's clipboard ends at one, Firefox's leaves it out. Pasted back
  // here, the text is as it was; a line copied with nothing marked goes in above the caret's, as CodeMirror puts it)
  const ended = new AbortController();
  let nulOut = null, bareOut = false, cutLine = null;
  // (marked text dragged off quickly: a first move of 10 px or more reached CodeMirror before the browser's dragstart, and it
  // marked from the press to there -- `ne two",` moved for "one". Moves are kept from it until the drag begins, 100 ms at most, and
  // during it: WebKit brings a few of them late)
  let press = null;
  view.contentDOM.addEventListener('mousedown', (e) => { gave = null; const at = e.button === 0 && e.detail === 1 ? view.posAtCoords({ x: e.clientX, y: e.clientY }) : null; press = at != null && view.state.selection.ranges.some((r) => !r.empty && r.from <= at && r.to >= at) ? { x: e.clientX, y: e.clientY, till: 0, drag: false } : null; }, true);
  addEventListener('mousemove', (e) => {
    if (!press) return;
    if (!e.buttons) { press = null; return; }
    if (!press.till && Math.max(Math.abs(e.clientX - press.x), Math.abs(e.clientY - press.y)) < 10) return;
    if (!press.till) { press.till = performance.now() + 100; press.timer = setTimeout(kept, 100); }
    if (press.drag || performance.now() < press.till) { press.last = e; e.stopPropagation(); } else press = null;
  }, { capture: true, signal: ended.signal });
  // (no drag began -- the press past the end of a marked line, on its edge, Shift held: the last move kept goes to CodeMirror
  // after all, once the time is over or the button let go. A word marked in 100 ms was not marked)
  let gave = null; // (WebKit begins some drags later still: the mark as it was before the move handed on)
  const kept = () => { if (press && press.drag) return; const m = press && press.last; if (m) gave = { sel: view.state.selection, doc: view.state.doc, till: performance.now() + 1000 }; if (press) clearTimeout(press.timer); press = null; if (m && !ended.signal.aborted) view.contentDOM.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true, view: window, clientX: m.clientX, clientY: m.clientY, screenX: m.screenX, screenY: m.screenY, buttons: 1, ctrlKey: m.ctrlKey, shiftKey: m.shiftKey, altKey: m.altKey, metaKey: m.metaKey })); };
  addEventListener('mouseup', (e) => { if (e.button === 0) kept(); }, { capture: true, signal: ended.signal });
  view.contentDOM.addEventListener('dragstart', () => {
    if (gave && gave.doc === view.state.doc && performance.now() < gave.till) { view.dispatch({ selection: gave.sel }); press = { drag: true, till: Infinity }; }
    gave = null; if (press) press.drag = true;
  }, true);
  addEventListener('dragend', () => { press = null; }, { capture: true, signal: ended.signal });
  // (another text of the page copied since: its own U+FFFD stays one)
  addEventListener('copy', (e) => { if (!view.contentDOM.contains(e.target)) nulOut = null; }, { capture: true, signal: ended.signal }); addEventListener('cut', (e) => { if (!view.contentDOM.contains(e.target)) nulOut = null; }, { capture: true, signal: ended.signal });
  // (WebKit: with nothing marked one Ctrl+X brings the cut event twice -- two lines went, the clipboard had the second alone.
  // The second of one press leaves the text, and the clipboard as the first made it)
  view.contentDOM.addEventListener('cut', (e) => {
    if (cutLine === null || !e.clipboardData || !view.state.selection.ranges.every((r) => r.empty)) return;
    e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData.setData('text/plain', cutLine.replaceAll('\0', '\ufffd'));
  }, true);
  // (after a cut of something marked too: with a word marked and a caret after it, the second took the lines of both)
  // (and to the next key at most: of presses queued while the page is busy, Chromium brings the next before the timer: its line stayed)
  view.contentDOM.addEventListener('keydown', () => { cutLine = null; }, true);
  view.contentDOM.addEventListener('cut', (e) => { if (e.defaultPrevented && e.clipboardData) { cutLine = e.clipboardData.getData('text/plain'); setTimeout(() => { cutLine = null; }, 0); } });
  for (const type of ['copy', 'cut']) {
    view.contentDOM.addEventListener(type, () => { bareOut = view.state.selection.ranges.every((r) => r.empty); }, true);
    view.contentDOM.addEventListener(type, (e) => { const s = e.clipboardData ? e.clipboardData.getData('text/plain') : ''; nulOut = s.includes('\0') || (NBSP_LOST && s.includes('\xa0')) ? { s, sent: s.replaceAll('\0', '\ufffd'), bare: bareOut } : null; });
  }
  // (dragged within the editor, the same: WebKit's drag brings U+00A0 as a space and ends at a NUL -- `a\0b` moved left "a")
  let dragOut = null;
  view.contentDOM.addEventListener('dragstart', () => { const r = view.state.selection.main, s = NBSP_LOST ? view.state.sliceDoc(r.from, r.to) : ''; dragOut = /[\0\xa0]/.test(s) ? s : null; }, true);
  // (only for what the drag brings of it: the line dragged gone meanwhile, its dragend comes to nobody, and another text dropped next was this one)
  view.contentDOM.addEventListener('drop', (e) => { const got = e.dataTransfer ? e.dataTransfer.getData('text/plain').replace(/\r\n?/g, '\n').replaceAll('\xa0', ' ') : ''; if (dragOut !== null && [dragOut, dragOut.split('\0')[0], dragOut.replaceAll('\0', '\ufffd')].some((s) => s.replaceAll('\xa0', ' ') === got)) { putBack = dragOut; setTimeout(() => { putBack = null; }, 0); } dragOut = null; }, true);
  addEventListener('dragend', () => { dragOut = null; }, { capture: true, signal: ended.signal });
  view.contentDOM.addEventListener('paste', (e) => {
    const sel = view.state.selection;
    if (!nulOut || view.state.readOnly || !e.clipboardData) return;
    // (WebKitGTK puts U+00A0 on the clipboard as a plain space: a value cut and pasted back was another, unseen)
    const got = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n');
    if (got !== nulOut.sent && !(NBSP_LOST && got === nulOut.sent.replaceAll('\xa0', ' '))) return;
    if (sel.ranges.length > 1) { putBack = nulOut.s; setTimeout(() => { putBack = null; }, 0); return; } // (at several carets: CodeMirror deals the lines out)
    e.preventDefault(); e.stopImmediatePropagation();
    const { s, bare } = nulOut, at = sel.main.head, o = { userEvent: 'input.paste', scrollIntoView: true };
    if (bare && sel.main.empty) view.dispatch({ ...o, changes: { from: view.state.doc.lineAt(at).from, insert: s + '\n' }, selection: { anchor: at + s.length + 1 } });
    else view.dispatch(view.state.replaceSelection(s), o);
  }, true);
  view.dom.addEventListener('paste', (e) => { const s = held && view.contentDOM.contains(e.target) && e.clipboardData ? e.clipboardData.getData('text/plain') : ''; if (s) { e.preventDefault(); e.stopPropagation(); held.push(s.replace(/\r\n?/g, '\n')); } }, true);
  view.contentDOM.addEventListener('compositionend', () => { const at = composeAt; composeAt = -1; if (at > 0) setTimeout(() => { if (view.state.doc.length > composeLen /* (not a cancelled one) */ && /^\S\S$/.test(view.state.sliceDoc(at - 1, at + 1))) view.dispatch({ changes: { from: at, insert: ' ' }, userEvent: 'input.type.compose' }); /* (as the composition's: one step with it) */ else if (view.state.doc.length === composeLen && view.state.selection.main.empty && view.state.selection.main.from === at) spotAt = at; }, 0); if (composeWaiting) { composeWaiting = false; setTimeout(() => { if (opts.onChange) opts.onChange(); }, 0); } });
  // a whole-text step kept out of the history (BIG_STEP): a fresh state, the
  // text before it in the one slot (and Undo's in a redo slot), with what a
  // fresh state loses put back: the caret's line (or the selection the slot
  // kept) and the scroll, highlighting re-checked, the focus, an open find box
  // and its query (it closed, the focus on the page: typing went nowhere)
  const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');
  let placing = null; // (a swapped text's scroll, not yet put on measured heights)
  function fresh(doc, keep, caret = null) {
    for (const s of stepSels) s.n = null; // (another history: its own count)
    const st = view.state, head = st.selection.main.head;
    // (the caret's line kept where it was on the screen: the old scrollTop put
    // line 20000 off it when the text above changed height)
    const offset = view.lineBlockAt(head).top - view.scrollDOM.scrollTop;
    // (the state itself kept, its history with it: an Undo of the step goes
    // back to it, and on through what was typed before -- an 18 MB Minify
    // undone stopped there, the typing before it out of reach)
    const was = { doc: st.doc, anchor: st.selection.main.anchor, head, offset, state: st, redoN, floor: keep === null ? redoN : redoFloor }; // (floor: a big step leaves all of its redo branch behind; a swap keeps the floor it had)
    const panel = view.dom.querySelector('.cm-search');
    // (every field of the find box: the replace text and the case, regexp and
    // word toggles were lost, the query alone kept)
    const fields = panel ? [...panel.querySelectorAll('input[name]')].map((el) => [el.name, el.type === 'checkbox' ? el.checked : el.value, el.type === 'checkbox']) : null;
    const act = document.activeElement;
    const inPanel = panel && act && panel.contains(act) ? act.getAttribute('name') : null;
    const hadFocus = view.hasFocus || (act && view.dom.contains(act));
    let sel;
    if (keep) sel = { anchor: Math.min(keep.anchor, doc.length), head: Math.min(keep.head, doc.length) };
    else if (caret) sel = caret;
    else { const ln = Math.min(st.doc.lineAt(head).number, doc.lines); const at = doc.line(ln).from; sel = { anchor: at, head: at }; }
    const p = isPlain(doc.toString()); plain = p;
    if (keep && keep.state && keep.state.doc === doc) {
      // (its settings as they are now: it may have been kept read-only, mid-step)
      view.setState(keep.state); redoN = keep.redoN || 0; redoFloor = keep.floor || 0;
      view.dispatch({ effects: [lockC.reconfigure([]), lang.reconfigure(langExt()), labelC.reconfigure(label())] });
    } else { view.setState(EditorState.create({ doc, selection: sel, extensions: extensions() })); redoN = 0; redoFloor = 0; }
    const off = keep ? keep.offset : offset;
    const place = () => { view.scrollDOM.scrollTop = Math.max(0, view.lineBlockAt(sel.head).top - off); };
    place(); placing = place; requestAnimationFrame(() => { if (placing === place) placing = null; place(); }); // (again once measured: the first is on estimated heights)
    if (fields) {
      view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', keyCode: 70, ctrlKey: !IS_MAC, metaKey: IS_MAC, bubbles: true, cancelable: true }));
      const np = view.dom.querySelector('.cm-search');
      if (np) {
        for (const [name, v, box] of fields) {
          const el = np.querySelector(`input[name="${name}"]`);
          if (!el) continue;
          if (box) { if (el.checked !== v) { el.checked = v; el.dispatchEvent(new Event('change', { bubbles: true })); } }
          else { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true })); }
        }
      }
      const f = np && inPanel ? np.querySelector(`[name="${inPanel}"]`) : null;
      if (f) f.focus();
      else if (hadFocus) view.focus();
      else if (act && act.isConnected && act.focus) act.focus(); // (a page button pressed: the focus stays on it, not in the find box)
    } else if (hadFocus) view.focus();
    return was;
  }
  function bigStep(doc, caret) { bigUndo.push(fresh(doc, null, caret)); while (bigUndo.length > 1 && (bigUndo.length > BIG_KEEP || bigUndo.reduce((n, s) => n + s.doc.length, 0) > BIG_KEEP_CHARS)) bigUndo.shift(); bigRedo = []; }
  // the slot put back -- an edit as any other: the page re-parses it
  function swapBig(slot) {
    const cs = view.state.changes({ from: 0, to: view.state.doc.length, insert: slot.doc });
    const was = fresh(slot.doc, slot);
    pending = pending ? pending.compose(cs) : cs;
    if (opts.onChange) opts.onChange();
    if (opts.onStep) opts.onStep();
    return was;
  }
  // (the editor's own redo while it has steps of its own since the state was
  // kept; past them, the branch a big step left behind is no redo -- the big
  // step's is: Z typed, undone, Minify, Undo, Redo brought Z back, the Minify
  // never redone)
  function redoAll(v) { if (redoN > redoFloor) return redo(v) || redoBig(); return redoBig(); }
  // (not while a big step's text is still going in: the swap landed under it --
  // its span written at the other text's places, the page holding a third, valid)
  function undoBig() { if (filling) { if (opts.onBusy) opts.onBusy(); return true; } if (!bigUndo.length) return false; const s0 = bigUndo.pop(); bigRedo.push(swapBig(s0)); return true; }
  function redoBig() { if (filling) { if (opts.onBusy) opts.onBusy(); return true; } if (!bigRedo.length) return false; const s0 = bigRedo.pop(); bigUndo.push(swapBig(s0)); return true; }
  const clamp = (n) => Math.max(0, Math.min(n, view.state.doc.length));
  // (and the selection once more, alone: the history joins typing beside the last change to it -- a key typed at once
  // after a Format, its caret inside the text changed, was undone with the Format)
  const formatStep = (changes, selection) => { view.dispatch({ changes, userEvent: 'format', ...(selection ? { selection, scrollIntoView: true } : null) }); if (selection) view.dispatch({ selection }); };
  // (the selection as it will be once [from, to) is insert, only its white space another: read when the change goes in,
  // not when it was asked for -- the caret may have moved since. More changed, as a YAML Format may: its line and column)
  // (repaired: a Repair's text, the whole of it -- not white space only)
  function caretAfter(from, to, insert, repaired = false) {
    const st = view.state, m = st.selection.main, old = st.doc.sliceString(from, repaired ? to : Math.max(from, Math.min(to, m.to + 6))), /* (as far as is read: an escape the caret is in, whole) */ tail = from ? st.doc.sliceString(Math.max(0, from - 200), from) : '';
    // (a span that starts inside an escape -- "\u001B" to "\u001b" -- is mapped from the escape's start)
    const cut = repaired ? 0 : insideEscape(tail, old), esc = tail.slice(tail.length - cut), prev = tail.slice(0, tail.length - cut).slice(-1);
    if (repaired) { const r = mapRepairedRange(old, insert, m.from, m.to); if (r) return m.anchor <= m.head ? { anchor: r[0], head: r[1] } : { anchor: r[1], head: r[0] }; }
    const go = (p) => {
      if (p < from) return p;
      if (p > to) return p + insert.length - (to - from);
      const i = mapCaret(esc + old, esc + insert, p - from + cut, prev); if (i !== null) return from + Math.max(0, i - cut);
      const l = st.doc.lineAt(p); let at = 0; for (let n = l.number - st.doc.lineAt(from).number; n > 0; n--) { const k = insert.indexOf('\n', at); if (k < 0) break; at = k + 1; }
      const e = insert.indexOf('\n', at); return from + Math.min(at + (p - Math.max(l.from, from)), e < 0 ? insert.length : e);
    };
    const anchor = go(m.anchor); return { anchor, head: m.empty ? anchor : go(m.head) };
  }
  const applyDiags = (errors) => {
    // (a warning too -- a repeated key -- as the read-only view and Problems mark it)
    const diags = (errors || []).map((e) => {
      const from = clamp(e.offset ?? 0);
      return { from, to: clamp(from + 1), severity: e.severity === 'warning' ? 'warning' : 'error', message: e.said || e.message };
    });
    view.dispatch(setDiagnostics(view.state, diags));
  };
  // (a YAML block text's node ends past its last line break: selected with it, the next key typed or a Ctrl+X joined
  // the line below to it -- "- |" replaced took the next item in, a map's last such value the key after the map)
  const selEnd = (start, end) => (language === 'yaml' && end - start > 1 && view.state.doc.sliceString(clamp(end - 1), clamp(end)) === '\n' ? end - 1 : end);
  // (a caret first: the editor opens a fold only for the selection's head strictly inside it, and a YAML map's last value ends
  // where its fold does -- picked in the tree it stayed hidden, and the next key went in beside it. At the start of the line
  // its key is on: in the folds around it, not in its own, which stays closed. A text below its key has no row to open it by:
  // at its start; JSON too, its folds inside the brackets)
  const keyLine = (at) => { const d = view.state.doc; let l = d.lineAt(at); if (!l.text.slice(0, at - l.from).trim()) for (let n = l.number - 1; n > 0; n--) { const p = d.line(n); if (/^\s*[^\s#]/.test(p.text)) { l = p; break; } } return l.from; };
  const applySel = ([start, end], still = false) => {
    const anchor = clamp(start), head = clamp(selEnd(start, end));
    let n = syntaxTree(view.state).resolveInner(anchor, 1); while (n.parent && n.parent.from === anchor && n.parent.to <= head) n = n.parent;
    if (head !== anchor) view.dispatch({ selection: { anchor: language === 'yaml' && !(n.from === anchor && /Literal$/.test(n.name)) ? keyLine(anchor) : anchor }, annotations: noStep() });
    view.dispatch({ selection: { anchor, head }, scrollIntoView: !still });
  };
  // (a fold marker or a line number clicked while typing: the focus went to the scroller around the text, the keys after it nowhere)
  // (from the find box too, by a line number or a marker; by the scroll bar the focus stays in that box -- Enter there, for the next match, replaced the one found)
  let pressed = null; view.scrollDOM.addEventListener('mousedown', (e) => { pressed = e.target; }, true);
  view.scrollDOM.addEventListener('focus', (e) => { const was = e.relatedTarget; if (!was || !view.dom.contains(was)) return; if (was === view.contentDOM || (pressed && pressed.closest && pressed.closest('.cm-gutters'))) view.focus(); else was.focus(); });
  // (the text did not go in: filling stays on -- the page's own copy is the document, Download gives it whole -- and
  // what the view holds takes no typing, which would be lost; the next setText that goes in clears both)
  let bad = false;
  // (land(doc): what is left of a fill once its text is split -- run by it, or at once by finish(). True once run)
  let finishing = null;
  const landing = (text, land) => {
    const f = { landed: false, land(doc) { if (f.landed) return; f.landed = true; if (finishing === f) finishing = null; land(doc); }, now() { f.land(Text.of(text.split(/\r\n?|\n/))); } };
    return (finishing = f);
  };
  const broke = () => { bad = true; try { lock(true); } catch { /* (it holds nothing to lock) */ } held = null; }; // (typing refused, not kept for later)
  return {
    isEditor: true,
    // A loaded document starts a new editor state: nothing to undo, and the
    // previous text is not kept alive in the history. { undoable: true } (Format,
    // Repair) replaces the text as one step Undo can take back. Resolves true
    // once the text is in, false if a newer setText overtook it.
    // (caret: a Format's, or 'repair' -- the caret kept at its place in the text)
    async setText(text, { undoable = false, caret = false } = {}) {
      endCompose();
      const my = ++gen;
      if (!undoable || bad) held = null; // (a Format's text overtaken by another document: its keys are not this one's -- kept waiting, the editor took no typing at all, unsaid)
      if (bad) undoable = false; // (a fresh start: what the view holds -- nothing, or the first 64 KB -- was never the document, and Undo went back to it)
      { const p = isPlain(text); if (p !== plain) { plain = p; view.dispatch({ effects: lang.reconfigure(langExt()) }); } }
      suppress = true; filling = true; pending = null; // edits to the replaced text are void
      mark('jp:edit-fill-start');
      // a large new document shows its first lines at once, read-only (no
      // edits to carry over), while the rest is split; then the whole text
      // goes in as the editor's state (the shown lines' tree, appended to)
      const cut = !undoable && text.length >= SLICE_MIN && !text.includes('\r') ? text.indexOf('\n', FIRST_CHARS) : -1;
      if (undoable) lock(true);
      const fill = landing(text, land);
      let head = null;
      if (cut > 0) {
        head = Text.of(text.slice(0, cut).split('\n'));
        view.setState(EditorState.create({ doc: head, extensions: [extensions(), EditorState.readOnly.of(true), EditorView.editable.of(false)] }));
        mark('jp:edit-first');
      }
      // (a throw while it is split -- out of memory: filling stays on, so the page reads its own whole
      // text, not the part shown -- set off, Download saved the first 64 KB; the page says it)
      let doc; try { doc = head ? await restOf(head, text, cut + 1, () => my === gen && !fill.landed) : await toText(text, () => my === gen && !fill.landed); } catch (err) { if (my === gen && !fill.landed) broke(); throw err; }
      if (my !== gen || fill.landed) return fill.landed;
      mark('jp:edit-fill-split');
      fill.land(doc);
      return true;
      function land(doc) {
      try {
        // (the same text: no step at all -- a Format of a formatted text took an Undo to pass, and its Redo away)
        if (undoable && doc.length === view.state.doc.length && doc.eq(view.state.doc)) { /* unchanged */ }
        else if (undoable) {
          const len = view.state.doc.length, selection = caret ? caretAfter(0, len, text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text, caret === 'repair') : null;
          if (doc.length > BIG_STEP || len > BIG_STEP) bigStep(doc, selection);
          else formatStep({ from: 0, to: len, insert: doc }, selection);
        }
        else { bigUndo = []; bigRedo = []; redoN = 0; redoFloor = 0; stepSels = []; view.setState(EditorState.create({ doc, extensions: extensions() })); }
      } catch (err) { broke(); throw err; }
      const ops = undoable ? held : null;
      bad = false; suppress = false; filling = false; pending = null; if (undoable) lock(false);
      mark('jp:edit-fill-view');
      if (wantDiags) { applyDiags(wantDiags); wantDiags = null; }
      if (wantSel) { applySel(wantSel); wantSel = null; }
      typeHeld(ops);
      }
    },
    // [from, to) of the text replaced by insert, as one step Undo takes back
    // (Format of a mostly formatted text: only what it changed goes in).
    // Not an edit, the caret kept at its place in the text. Resolves true once in,
    // false if a setText overtook it.
    async replaceRange(from, to, insert) {
      const my = ++gen;
      suppress = true; filling = true; pending = null; lock(true);
      const fill = landing(insert, land);
      let doc; try { doc = await toText(insert, () => my === gen && !fill.landed); } catch (err) { if (my === gen && !fill.landed) broke(); throw err; }
      if (my !== gen || fill.landed) return fill.landed;
      fill.land(doc);
      return true;
      function land(doc) {
      // its own Undo step: a change with no user event joins the typing before it
      try { if (to - from === doc.length && view.state.doc.sliceString(from, to) === doc.toString()) { /* (the same text: no step) */ } else { const st = view.state, selection = caretAfter(from, to, insert); if (st.doc.length > BIG_STEP || doc.length > BIG_STEP) bigStep(st.doc.replace(from, to, doc), selection); else formatStep({ from, to, insert: doc }, selection); } }
      catch (err) { broke(); throw err; }
      const ops = held;
      suppress = false; filling = false; pending = null; lock(false);
      mark('jp:edit-fill-view');
      if (wantDiags) { applyDiags(wantDiags); wantDiags = null; }
      if (wantSel) { applySel(wantSel); wantSel = null; }
      typeHeld(ops);
      }
    },
    getText() { return view.state.doc.toString(); },
    // true until the first setText, and while one is still splitting: the editor does not yet hold
    // the text the caller handed over, so the caller's copy is the document
    isFilling() { return filling; },
    // (its find box, by the key that opens it: a finger has no Ctrl+F)
    find() { view.focus(); view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', keyCode: 70, ctrlKey: !IS_MAC, metaKey: IS_MAC, bubbles: true, cancelable: true })); },
    // (keys typed while a Format's text goes in wait for it: finish() puts the text in now, and them after it -- the page
    // reads the document whole as it leaves it, by New, another file, Back or Done. A split under way counts for nothing)
    holdsKeys() { return !!(held && held.length); },
    finish() { if (held && held.length && finishing) finishing.now(); },
    hasChanges() { return !!pending; },
    get composing() { return !!view.composing; }, // (an IME composition under way: its text not yet typed)
    length() { return view.state.doc.length; },
    // The pending edits as { base, len, changes: [[from, to, insert], ...] }
    // (positions in the base text, ascending; base/len are the lengths before
    // and after), or null when there are none. Clears them.
    // (the changes not taken yet, left where they are)
    changesNow() {
      if (!pending || filling) return null;
      const changes = [];
      pending.iterChanges((fromA, toA, _fromB, _toB, ins) => { changes.push([fromA, toA, ins.toString()]); });
      return changes;
    },
    takeChanges() {
      const changes = this.changesNow();
      if (!changes) return null;
      const out = { base: pending.length, len: pending.newLength, changes };
      pending = null;
      return out;
    },
    // 'json' | 'yaml'
    setLanguage(l) {
      const next = l === 'yaml' ? 'yaml' : 'json';
      if (next === language) return;
      language = next;
      view.dispatch({ effects: [lang.reconfigure(langExt()), labelC.reconfigure(label())] });
    },
    setDiagnostics(errors) { if (filling) wantDiags = errors || []; else applyDiags(errors); },
    // (its line in the view)
    inSight(pos) { const b = view.lineBlockAt(clamp(pos)), t = view.scrollDOM.scrollTop; return b.bottom > t && b.top < t + view.scrollDOM.clientHeight; },
    // (still: the view not scrolled to it)
    selectRange(start, end, still = false) { if (filling) wantSel = [start, end]; else applySel([start, end], still); },
    // (the offset of the first line in sight: Done opens the read-only view there)
    // (a drop's point as the caret: dropped text went in at the caret)
    // (the browser's caret at the point first: posAtCoords, its measure stale
    // after a whole-text change, gave the text's end)
    caretAt(x, y) {
      let pos = null;
      const r = document.caretRangeFromPoint ? document.caretRangeFromPoint(x, y) : null;
      const cp = !r && document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : null;
      const node = r ? r.startContainer : cp && cp.offsetNode, off = r ? r.startOffset : cp && cp.offset;
      if (node && view.contentDOM.contains(node)) { try { pos = view.posAtDOM(node, off); } catch { pos = null; } }
      if (pos == null) pos = view.posAtCoords({ x, y });
      if (pos == null) return false;
      view.dispatch({ selection: { anchor: pos } }); return true;
    },
    // (measured first: read in the task of a swap -- Done with keys held -- the scroll was cut at the old height, 7,000 records up)
    topOffset() { try { view.lineBlockAtHeight(0); if (placing) { placing(); placing = null; } return view.lineBlockAtHeight(Math.max(0, view.scrollDOM.scrollTop)).from; } catch { return 0; } },
    scrollToOffset(off) { if (!filling) view.dispatch({ effects: EditorView.scrollIntoView(clamp(off), { y: 'center' }) }); },
    scrollTopTo(off) { if (!filling) view.dispatch({ effects: EditorView.scrollIntoView(clamp(off), { y: 'start', yMargin: 0 }) }); }, // (a line at the top, as it was) (no margin: 5 px of the line above showed, taken for the top line at Done -- the view went up a line each round)
    cursorOffset() { return view.state.selection.main.head; },
    selectionFrom() { return view.state.selection.main.from; },
    // (the caret just set stands where a value would be)
    around(at) { return view.state.sliceDoc(Math.max(0, at - 1), at + 1); },
    valueSpot() { const m = view.state.selection.main; if (!filling && m.empty) spotAt = m.from; },
    selectionTo() { return view.state.selection.main.to; }, // (a node's selection starts at it; its end is past it)
    undo() { endCompose(); return undo(view) || undoBig(); }, // (false: nothing to undo)
    redo() { endCompose(); return redoAll(view); },
    focus() { view.focus(); },
    clear() { this.setText(''); },
    destroy() { gen++; finishing = null; nulOut = null; ended.abort(); if (resizeObs) resizeObs.disconnect(); view.destroy(); },
  };

  // (a composition still open as the page changes the text under it -- its Undo button, a load: ended first, by the focus, as
  // CodeMirror itself does. Left open, the page never read the undone text, and on Android the next word went in by the
  // old text's places, over what stood there)
  function endCompose() { if (view.compositionStarted && view.hasFocus) { view.contentDOM.blur(); view.contentDOM.focus({ preventScroll: true }); } }
  // text -> CodeMirror Text. Small texts, and any with '\r' (CodeMirror's own
  // split treats \r\n and a lone \r as line breaks; keep its exact behaviour),
  // go through Text.of(split) at once; a large '\n' text is split in slices.
  async function toText(text, current) {
    if (text.length < SLICE_MIN || text.includes('\r')) return Text.of(text.split(/\r\n?|\n/));
    return splitText(Text, text, current);
  }
  // head (the text's lines before the line break at from - 1) with the rest appended
  function restOf(head, text, from, current) {
    return splitText(Text, text, current, { from, head });
  }
}

// (a piece cut out of the text -- the history takes one of what each edit erases -- is, in every browser's engine, a window on the
// line it was cut from, and holds that whole line: in a one-line text each word erased or typed over kept the text once more,
// 5.2 MB an edit at 5 MB, the 100 steps of Undo 630 MB. The first and last line of a piece, the only ones cut, are made strings of
// their own; not of a piece past half the text, which holds no more than twice itself)
// (WebKit gives (' ' + s).slice(1) back as the same window, and makes a window of 2 characters too: joined, a string is written anew)
const ownString = (s) => (s.length < (NBSP_LOST ? 2 : 13) ? s : [' ', s].join('').slice(1)); // (elsewhere under 13 characters: copied anyway)
const ownText = (Text) => {
  const slice = Text.prototype.slice, own = ownString;
  if (!slice || slice.owns) return;
  Text.prototype.slice = function (from, to) {
    const t = slice.call(this, from, to);
    if (t.length < 2 || t.length > this.length / 2) return t;
    let a = t, b = t; while (a.children) a = a.children[0]; while (b.children) b = b.children[b.children.length - 1];
    if (a.text && b.text) { a.text[0] = own(a.text[0]); b.text[b.text.length - 1] = own(b.text[b.text.length - 1]); }
    return t;
  };
  Text.prototype.slice.owns = true;
};

const SLICE_MIN = 1 << 20; // chars: below this the split is a few ms, done at once
const FIRST_CHARS = 1 << 16; // chars shown before the rest is split (screens of lines)
const NBSP_LOST = typeof navigator !== 'undefined' && /AppleWebKit/.test(navigator.userAgent || '') && !/Chrom/.test(navigator.userAgent || '');
const yieldToPage = () => (globalThis.scheduler && scheduler.yield ? scheduler.yield() : new Promise((r) => setTimeout(r, 0)));

const CHUNK_LINES = 4096; // lines per Text.of: ~1 ms each, so no step freezes the page

// Text.of(text.split('\n')) for the text from offset `from` (appended after
// head and a line break, if head is given), built in chunks of `chunk` lines
// as the split goes: the whole tree is never built in one blocking step.
// Yields to the page about every sliceMs; null if current() turns false at a
// yield (a newer text overtook it).
export async function splitText(Text, text, current = () => true, { sliceMs = 8, yielder = yieldToPage, from = 0, head = null, chunk = CHUNK_LINES } = {}) {
  let doc = head;
  let lines = head ? [''] : []; // a leading '' is the line break after head
  let pos = from;
  let deadline = performance.now() + sliceMs;
  for (;;) {
    const nl = text.indexOf('\n', pos);
    lines.push(nl < 0 ? text.slice(pos) : text.slice(pos, nl));
    if (nl < 0 || lines.length >= chunk) {
      const part = Text.of(lines);
      doc = doc ? doc.append(part) : part;
      if (nl < 0) return doc;
      lines = [''];
      if (performance.now() > deadline) {
        await yielder();
        if (!current()) return null;
        deadline = performance.now() + sliceMs;
      }
    }
    pos = nl + 1;
  }
}