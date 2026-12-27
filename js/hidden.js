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
export const hiddenRe = (flags = 'g') => new RegExp(`[${HIDDEN_CHARS}]`, flags);
