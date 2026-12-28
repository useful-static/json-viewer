// The page's own shortcuts: which key, and whether its modifier is held --
// one reading for every handler, as the editor (CodeMirror) reads them

const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || '');

// (its name, for the messages that name a shortcut: "Ctrl+Z undoes it" was said on a Mac, where Ctrl+Z does nothing)
export const MOD = IS_MAC ? 'Cmd' : 'Ctrl';

// the shortcut modifier alone: Cmd on a Mac, Ctrl elsewhere -- not Ctrl+Alt,
// which is AltGr on Windows (Ctrl+Alt+S, a layout's character, downloaded),
// and not a Mac's Ctrl (Ctrl+F and Ctrl+O move the caret in a text box there:
// they opened Search and the file picker)
export function modKey(e) {
  if (e.altKey) return false;
  return IS_MAC ? !!e.metaKey && !e.ctrlKey : !!e.ctrlKey && !e.metaKey;
}

// the letter a shortcut names: the key's own when it is a Latin letter (a
// Dvorak "o" is O), else its place on the keyboard -- Ctrl+F on a Russian
// layout is key "а" at KeyF: none of the page's shortcuts answered it
export function keyLetter(e) {
  const k = e.key || '';
  // (its own key when it is a Latin letter or ASCII punctuation -- Dvorak's ";" sits at KeyZ, AZERTY's "," at KeyM: Ctrl+;
  // undid, Ctrl+Shift+? minified; any other -- a letter of another script, a vowel sign (Hindi's at KeyS), "Process"
  // while an IME composes -- by its place)
  const m = /^Key([A-Z])$/.exec(e.code || '');
  // (a sign on a letter's key that keeps the letter's key code: an Arabic "}" is Shift and C's key -- Ctrl+Shift+C copied nothing,
  // Chrome opened its inspector. Dvorak's ";" and AZERTY's "," have their own)
  if (/^[\x21-\x7e]$/.test(k) && !(m && !/[a-z]/i.test(k) && e.keyCode === m[1].charCodeAt(0))) return k.toLowerCase();
  return m ? m[1].toLowerCase() : k.toLowerCase();
}
