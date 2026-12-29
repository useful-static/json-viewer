// tokens told by how they begin, under any key (put together here: no text of the repo looks like one)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secretHints } from '../js/share.js';

const z = (n) => 'x9'.repeat(Math.ceil(n / 2)).slice(0, n), GH = 'gh' + 'p_', GL = 'gl' + 'pat-', SL = 'xo' + 'xb-', ST = 'sk' + '_live_', GO = 'AI' + 'za';
test('a known token is said whatever its key', () => {
  for (const [v, said] of [[GH + z(36), 'a GitHub token'], ['github' + '_pat_' + z(82), 'a GitHub token'], [GL + z(20), 'a GitLab token'], [SL + '1'.repeat(12) + '-' + '2'.repeat(12) + '-' + z(24), 'a Slack token'], [ST + z(24), 'a Stripe key'], [GO + z(35), 'a Google API key'], ['-----BEGIN PGP PRIVATE KEY' + ' BLOCK-----', 'a private key']]) {
    for (const t of [JSON.stringify({ note: v }), `note: ${v}\n`, JSON.stringify([`https://example.com/?q=${v}`])]) assert.deepEqual(secretHints(t), [said], said + ' ' + t.slice(0, 12));
  }
  assert.equal(secretHints(JSON.stringify({ passphrase: 'correct4horse' })).length, 1);
});
test('ordinary words that begin alike are not', () => {
  for (const v of [GH + 'short', 'sk' + '_test_' + z(24), SL + 'names, as they begin', GO + 'wa and others', GL, 'BEGIN PGP PUBLIC KEY BLOCK', 'de' + ST + 'show']) assert.deepEqual(secretHints(JSON.stringify({ note: v })), [], v);
});
test('its time grows with the text', () => {
  for (const s of [GH, SL + '1', GO, ST, '-----BEGIN ', GL]) { const t = performance.now(); secretHints(JSON.stringify({ a: s.repeat(1e6 / s.length) })); assert.ok(performance.now() - t < 1500, s); }
});
