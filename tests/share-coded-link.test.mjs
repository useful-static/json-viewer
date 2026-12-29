// a share link whose = and & were coded on the way
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readShareFragment } from '../js/share.js';

test('a link with = and & coded is the same link', () => {
  const want = { payload: 'x-_9', kind: 'json', path: 'a[1]' }, link = 'path=a%5B1%5D&data=x-_9';
  for (const h of [link, link.replace('&', '&amp;'), encodeURIComponent(link), encodeURIComponent(encodeURIComponent(link)), link.replace(/=/g, '%3D')]) assert.deepEqual(readShareFragment('#' + h), want, h);
  assert.deepEqual(readShareFragment('#yaml%3DwAAA'), { payload: 'wAAA', kind: 'yaml', path: null });
  assert.deepEqual(readShareFragment('#path=a%26b%3Dc&data=x'), { payload: 'x', kind: 'json', path: 'a&b=c' });
  for (const h of ['#notes', '#data', '#database=x', '#other%3Dx', '#path=a', '#data%', '#path%3D%E0%A4%A']) assert.equal(readShareFragment(h), null, h);
});
