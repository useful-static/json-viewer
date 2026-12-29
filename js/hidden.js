// The characters a reader cannot see -- controls, format characters (bidi
// overrides and isolates, zero-width ones, the BOM), line and paragraph
// separators, and the blank Hangul fillers -- shown by code point wherever a
// document's text is drawn: the tree, the code view, the table, the graph,
// search previews, paths. One list: each view had its own copy, and a filler
// (U+3164) drawn as a blank in all of them was missing from every one.
// (and the grapheme joiner U+034F, two Khmer signs never drawn, U+2065 and the old format controls U+206A-206F, the
// annotation marks U+FFF9-FFFB: "ad\u034fmin" was drawn as "admin" in every view)
export const HIDDEN_CHARS = '\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u00ad\\u034f\\u061c\\u115f\\u1160\\u17b4\\u17b5\\u180e\\u200b\\u200e\\u200f\\u202a-\\u202e\\u2028\\u2029\\u2060-\\u206f\\u3164\\ufeff\\uffa0\\ufff9-\\ufffb';
// a new RegExp of one of them (flags: 'g' for replace, '' for test)
// (and the tag characters U+E0000-E007F, a surrogate pair each, never drawn: "admin" and "admin" with a sentence written in
// them after it were one row twice in the tree, the path bar, Insight and the editor. A flag emoji's own -- England's: a black
// flag, 3 to 6 of them and the end mark -- are kept)
const TAG = '\\udb40[\\udc30-\\udc39\\udc61-\\udc7a]', FLAG = '\\ud83c\\udff4';
// (each of a flag's by how many stand before it and after: 3 to 6 in all -- 1 to 6 before and up to 5 after kept two of a flag of 2, five of one of 7)
export const TAG_CHARS = `\\udb40[\\udc00-\\udc7f]${[1, 2, 3, 4, 5, 6].map((k) => `(?<!${FLAG}(?:${TAG}){${k}}(?=(?:${TAG}){${Math.max(0, 3 - k)},${6 - k}}\\udb40\\udc7f))`).join('')}(?<!${FLAG}(?:${TAG}){3,6}\\udb40\\udc7f)`;
export const hiddenRe = (flags = 'g') => new RegExp(`[${HIDDEN_CHARS}]|${TAG_CHARS}`, flags);
// (and half a surrogate pair, where a value or a key is shown: "\ud800", "\ud801" and "\ufffd" were one � in the table and
// the graph, the first two named in the tree)
export const shownRe = (flags = 'g') => new RegExp(`${hiddenRe('').source}|[\\ud800-\\udbff](?![\\udc00-\\udfff])|(?<![\\ud800-\\udbff])[\\udc00-\\udfff]`, flags);
export const jsonEscaped = (c) => c.split('').map((u) => '\\u' + u.charCodeAt(0).toString(16).padStart(4, '0')).join(''); // (a pair: two escapes)
