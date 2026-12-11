// CodeMirror 6 bundle entry for json.place M3 editing. esbuild bundles this
// (with the pinned @codemirror/* packages) into vendor/codemirror.mjs so the
// editor shares one @codemirror/state. basicSetup carries history (undo/redo),
// line numbers, fold gutter, search and the default keymaps.
export { EditorView, basicSetup } from 'codemirror';
export { EditorState, Text } from '@codemirror/state';
export { keymap } from '@codemirror/view';
export { json } from '@codemirror/lang-json';
export { lintGutter, setDiagnostics } from '@codemirror/lint';
export { undo, redo } from '@codemirror/commands';