// json.place editor (M3): a CodeMirror 6 editor for the code pane, lazy-loaded
// from vendor/codemirror.mjs. Returns null if the bundle is not staged, so the
// app falls back to the read-only code view. basicSetup carries undo/redo
// history, line numbers, fold gutter and search. Programmatic setText suppresses
// the change listener so loading/formatting does not feed back as an edit.
export async function createEditor(container, opts = {}) {
  let CM;
  try { CM = await import('../vendor/codemirror.mjs'); } catch { return null; }
  const { EditorView, EditorState, basicSetup, json, lintGutter, setDiagnostics, undo, redo } = CM;
  let suppress = false;
  const view = new EditorView({
    parent: container,
    state: EditorState.create({
      doc: '',
      extensions: [
        basicSetup,
        json(),
        lintGutter(),
        EditorView.updateListener.of((u) => { if (u.docChanged && !suppress && opts.onChange) opts.onChange(u.state.doc.toString()); }),
        EditorView.theme({
          '&': { fontSize: '13px', height: '100%' },
          '.cm-scroller': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', overflow: 'auto' },
          '&.cm-focused': { outline: 'none' },
        }),
        EditorView.contentAttributes.of({ 'aria-label': 'JSON source editor', spellcheck: 'false' }),
      ],
    }),
  });
  const clamp = (n) => Math.max(0, Math.min(n, view.state.doc.length));
  return {
    isEditor: true,
    setText(text) { suppress = true; view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } }); suppress = false; },
    getText() { return view.state.doc.toString(); },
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