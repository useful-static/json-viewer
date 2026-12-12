// CodeMirror 6 bundle entry for json.place M3 editing. esbuild bundles this
// (with the pinned @codemirror/* packages) into vendor/codemirror.mjs so the
// editor shares one @codemirror/state. basicSetup carries history (undo/redo),
// line numbers, fold gutter, search and the default keymaps.
export { EditorView, basicSetup } from 'codemirror';
export { EditorState, Text } from '@codemirror/state';
export { keymap, ViewPlugin, Decoration } from '@codemirror/view';
export { json } from '@codemirror/lang-json';
export { yaml } from '@codemirror/lang-yaml';
// (a language that can change while the editor lives: JSON <-> YAML)
export { Compartment } from '@codemirror/state';
export { lintGutter, setDiagnostics } from '@codemirror/lint';
export { undo, redo } from '@codemirror/commands';
// the page's own token colours (CSS variables, so both themes): basicSetup's
// default style is a fallback that steps aside for these
export { HighlightStyle, syntaxHighlighting, syntaxTree } from '@codemirror/language';
export { tags } from '@lezer/highlight';