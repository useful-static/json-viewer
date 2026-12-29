// a file that is no JSON at all, named for what it is
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notJson } from '../js/limits.js';

test('named', () => {
  for (const [t, w] of [
    ['<?xml version="1.0"?>\n<a/>', /^this is XML/], ['\ufeff<contacts>\n<c/></contacts>', /^this is XML/], ['<svg xmlns="x">', /^this is XML/],
    ['{\\rtf1\\ansi Dear Ann}', /RTF/],
    ['; s\n[server]\nhost = example.com\nport = 8080\n\n[user]\nname = ann\n', /settings file/], ['# s\nHOST=example.com\nexport PORT=8080\nNAME="Ann Berg"\n', /settings file/], ['title = "C"\n\n[owner]\nages = [41, 9]\n', /settings file/],
    ['Dear Ann,\n\nplease find the numbers attached.\n', /^there is no JSON in this text/], ['Grüße aus Bern', /^there is no JSON/],
  ]) assert.match(notJson(t), w, t);
});
test('not named: a broken JSON, or code', () => {
  for (const t of ['', '{"a": 1,}', '{a: 1}', "{'a': 1}", '"a": 1, "b": 2', 'a: 1,\nb: 2,', 'tru', 'hello', '12,5', '<', '< 5', 'var x = {"a": 1};', 'x = 1;\ny = 2;', 'a == b\nc == d', 'Hi, here it is:\n{"a": 1', '[1, 2', '[server]', 'cb({"a": 1})']) assert.equal(notJson(t), '', t);
});
test('in time as the text is long', () => {
  const a = Date.now(); for (const c of [' ', 'a', '=', 'a=', '[', '<a ', 'a\n', '#\n']) notJson(c.repeat(3e6 / c.length)); assert.ok(Date.now() - a < 2000);
});
