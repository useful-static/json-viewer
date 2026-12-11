// json.place editor (M3): a CodeMirror 6 editor for the code pane, lazy-loaded
// from vendor/codemirror.mjs. Returns null if the bundle is not staged, so the
// app falls back to the read-only code view. basicSetup carries undo/redo
// history, line numbers, fold gutter and search. Programmatic setText suppresses
// the change listener so loading/formatting does not feed back as an edit.
export async function createEditor(container, opts = {}) {
  let CM;
  performance.mark('jp:edit-import');
  try { CM = await import('../vendor/codemirror.mjs'); } catch { return null; }
  performance.mark('jp:edit-imported');
  const { EditorView, EditorState, basicSetup, json, lintGutter, setDiagnostics, undo, redo } = CM;
  let suppress = false;
  // The user's edits since the caller last took them, composed into one
  // ChangeSet against the text the caller last handed over (setText). The
  // caller ships these to the worker, which holds that text too, so a pause in
  // typing never builds or copies the whole document on the main thread.
  let pending = null;
  const extensions = [
    basicSetup,
    json(),
    lintGutter(),
    EditorView.updateListener.of((u) => {
      if (!u.docChanged || suppress) return;
      pending = pending ? pending.compose(u.changes) : u.changes;
      if (opts.onChange) opts.onChange();
    }),
    EditorView.theme({
      '&': { fontSize: '13px', height: '100%' },
      '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', overflow: 'auto' },
      '&.cm-focused': { outline: 'none' },
    }),
    EditorView.contentAttributes.of({ 'aria-label': 'JSON source editor', spellcheck: 'false' }),
  ];
  const view = new EditorView({ parent: container, state: EditorState.create({ doc: '', extensions }) });
  const clamp = (n) => Math.max(0, Math.min(n, view.state.doc.length));
  return {
    isEditor: true,
    // A loaded document starts a new editor state: nothing to undo, and the
    // previous text is not kept alive in the history. { undoable: true } (Format,
    // Repair) replaces the text as one step Undo can take back.
    setText(text, { undoable = false } = {}) {
      suppress = true;
      try {
        if (undoable) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
        else view.setState(EditorState.create({ doc: text, extensions }));
      } finally { suppress = false; pending = null; }
    },
    getText() { return view.state.doc.toString(); },
    length() { return view.state.doc.length; },
    // The pending edits as { base, len, changes: [[from, to, insert], ...] }
    // (positions in the base text, ascending; base/len are the lengths before
    // and after), or null when there are none. Clears them.
    takeChanges() {
      if (!pending) return null;
      const changes = [];
      pending.iterChanges((fromA, toA, _fromB, _toB, ins) => { changes.push([fromA, toA, ins.toString()]); });
      const out = { base: pending.length, len: pending.newLength, changes };
      pending = null;
      return out;
    },
    setDiagnostics(errors) {
      const diags = (errors || []).filter((e) => e.severity !== 'warning').map((e) => {
        const from = clamp(e.offset ?? 0);
        return { from, to: clamp(from + 1), severity: 'error', message: e.message };
      });
      view.dispatch(setDiagnostics(view.state, diags));
    },
    selectRange(start, end) { view.dispatch({ selection: { anchor: clamp(start), head: clamp(end) }, scrollIntoView: true }); },
    scrollToOffset(off) { view.dispatch({ effects: EditorView.scrollIntoView(clamp(off), { y: 'center' }) }); },
    cursorOffset() { return view.state.selection.main.head; },
    undo() { undo(view); },
    redo() { redo(view); },
    focus() { view.focus(); },
    clear() { this.setText(''); },
    destroy() { view.destroy(); },
  };
}