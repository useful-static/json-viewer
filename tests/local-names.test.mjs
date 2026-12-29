// A link's ?src= to a name only a local network has: asked first, as .local and .lan are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localTarget } from '../js/url-fail.js';
test('names of an office or a home network are local; public ones that look like them are not', () => {
  for (const h of ['wiki.corp', 'nas.home', 'x.intranet', 'db.private', 'nas.lan', 'x.local']) assert.equal(localTarget(`http://${h}/a.json`, 'https://json.place/'), h);
  for (const h of ['corp.example.com', 'home.example.com', 'xcorp.example', 'athome.example']) assert.equal(localTarget(`https://${h}/a.json`, 'https://json.place/'), null);
});
