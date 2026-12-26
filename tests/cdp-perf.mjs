// json.place CDP perf driver: launches headless Chromium with a debugging port,
// navigates to tests/perf.html, and polls in REAL time until the probe writes
// its results. Every CDP send has a timeout so a blocked renderer cannot hang
// the driver. Node's WebSocket (run with --experimental-websocket on Node 20).
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = process.env.CDP_PORT || 9222;
const PAGE = process.argv[2];
const ELEM = process.argv[3] || 'out';
const DONE = process.argv[4] || 'PERF DONE';
const FAIL = process.argv[5] || '';
const CHROME = process.env.CHROME || 'chromium';
if (!PAGE) { console.error('usage: node --experimental-websocket tests/cdp-perf.mjs <url> [elemId] [doneMarker] [failMarker]'); process.exit(2); }
if (typeof WebSocket === 'undefined') { console.error('PERF FAIL: no WebSocket (run node with --experimental-websocket, or Node 22+)'); process.exit(1); }

// --expose-gc + precise memory info: the probe collects garbage before it reads
// the heap, so heap_mb is what the page holds, not when the GC last ran
// (no name resolves but the local server's: the page's sibling-site list
// from known.name was fetched by every smoke and perf run)
// (a profile of its own, removed after: without one the run used -- and
// wrote to -- the user's default Chromium profile)
const PROFILE = mkdtempSync(join(process.env.CDP_PROFILE_DIR || tmpdir(), 'jp-cdp-'));
const chrome = spawn(CHROME, ['--headless', `--user-data-dir=${PROFILE}`, '--no-first-run', '--no-default-browser-check', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost', '--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=127.0.0.1;localhost;[::1]', '--disable-gpu', '--no-sandbox', '--js-flags=--expose-gc', '--enable-precise-memory-info', `--remote-debugging-port=${PORT}`, 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch {} try { rmSync(PROFILE, { recursive: true, force: true, maxRetries: 3 }); } catch {} };
process.on('exit', cleanup);
// (the profile removed once Chromium has exited: removed while it still wrote
// there, it was left behind)
async function shutdown(code) {
  const gone = new Promise((res) => { if (chrome.exitCode !== null || chrome.signalCode !== null) res(); else chrome.once('exit', res); });
  try { chrome.kill('SIGKILL'); } catch {}
  await Promise.race([gone, sleep(5000)]);
  try { rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  process.exit(code);
}
// (every stop: SIGINT and SIGHUP left Chromium running and its profile)
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => { shutdown(1); });

async function getJSON(path) { const res = await fetch(`http://127.0.0.1:${PORT}${path}`); return res.json(); }

let wsUrl = null;
for (let i = 0; i < 60 && !wsUrl; i++) {
  await sleep(250);
  try { const t = await getJSON('/json/list'); const p = t.find((x) => x.type === 'page'); if (p) wsUrl = p.webSocketDebuggerUrl; } catch {}
}
if (!wsUrl) { console.error('PERF FAIL: no CDP page target'); await shutdown(1); }

const ws = new WebSocket(wsUrl);
let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++msgId;
  const t = setTimeout(() => { pending.delete(id); rej(new Error('CDP timeout: ' + method)); }, 15000);
  pending.set(id, (m) => { clearTimeout(t); res(m); });
  ws.send(JSON.stringify({ id, method, params }));
});
try {
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('connect timeout')), 10000); ws.onopen = () => { clearTimeout(t); res(); }; ws.onerror = () => { clearTimeout(t); rej(new Error('ws error')); }; });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: PAGE });
  let text = '';
  const deadline = Date.now() + 120000;
  const done = (t) => t.includes(DONE) || (FAIL && t.includes(FAIL));
  while (Date.now() < deadline) {
    await sleep(500);
    try {
      const r = await send('Runtime.evaluate', { expression: `document.getElementById(${JSON.stringify(ELEM)}) ? document.getElementById(${JSON.stringify(ELEM)}).textContent : ''`, returnByValue: true });
      text = (r.result && r.result.result && r.result.result.value) || '';
      if (done(text)) break;
    } catch { /* renderer busy; retry */ }
  }
  console.log(text || 'PERF FAIL: probe produced no output');
  await shutdown(text.includes(DONE) ? 0 : 1);
} catch (err) {
  console.error('PERF FAIL: ' + err.message);
  await shutdown(1);
}