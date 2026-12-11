// json.place input limits: a document is read in the browser, so an unbounded
// input exhausts the tab. Cap the text, and refuse a share link too large to
// survive a chat app or the URL bar.
export const MAX_TEXT = 100 * 1048576;        // 100 MiB of text
export const SHARE_HARD_CAP = 2 * 1048576;    // 2 MiB encoded fragment
export const SHARE_SOFT_CAP = 32 * 1024;      // warn past this (chat apps truncate)
export const EDIT_DEFAULT_MAX = 10 * 1048576; // a document up to this opens in the editor

export function tooLarge(bytes) {
  return `document is too large (${(bytes / 1048576).toFixed(1)} MB); the limit is ${MAX_TEXT / 1048576} MB`;
}