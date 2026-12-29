// UTF-8 bytes under another charset's name: read as UTF-8, and the name said is the header's own, not the decoder's
import test from 'node:test';
import assert from 'node:assert/strict';
import { utf8Text } from '../js/wasm-parse.js';

test('the charset the server named is said in its own word', () => {
  const b = new TextEncoder().encode('{"a":"\u00e9"}');
  assert.equal(utf8Text(b, 'iso-8859-1').notNamed, 'iso-8859-1');
  assert.equal(utf8Text(b, 'windows-1252').notNamed, 'windows-1252');
  for (const c of ['utf8', 'UTF-8', 'no-such-charset', null]) assert.equal(utf8Text(b, c).notNamed, undefined, String(c));
  assert.equal(utf8Text(new TextEncoder().encode('{"a":1}'), 'iso-8859-1').notNamed, undefined);
});
