// a share link with only its = or only its & coded on the way, its path holding both
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readShareFragment } from '../js/share.js';

test('the path keeps its own = and &', () => {
  for (const path of ['a', 'a=b', 'a&b', '["x&data=y"]', '["&yaml="]', '["%3D"]', '["%26data%3D"]', '["100%"]', 'a&amp;b']) {
    const s = 'path=' + encodeURIComponent(path) + '&data=x-_9', want = { payload: 'x-_9', kind: 'json', path };
    for (const [n, h] of Object.entries({ whole: encodeURIComponent(s), '=': s.replace(/=/g, '%3D'), 'first =': s.replace('=', '%3D'), 'last =': s.replace(/=(?=[^=]*$)/, '%3d'), '&': s.replace('&', '%26'), '&amp;': s.replace('&', '&amp;'), '&amp; and =': s.replace('&', '&amp;').replace(/=/g, '%3D') })) assert.deepEqual(readShareFragment('#' + h), want, n + ' ' + path);
    const after = 'data=x-_9&path=' + encodeURIComponent(path);
    for (const h of [after, after.replace('&', '&amp;'), encodeURIComponent(after)]) assert.deepEqual(readShareFragment('#' + h), want, h);
  }
  for (const h of ['#notes', '#other%3Dx', '#path%3Da', '#database%3Dx']) assert.equal(readShareFragment(h), null, h);
});
