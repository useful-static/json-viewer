// A vendored library, imported. A failed import is kept by the browser --
// its retry failed the same, the file not asked for again, until a reload --
// so after a failure the next try asks at a new URL (?r=N). An import that
// does not answer in LIB_WAIT is said, and the command that waited fails
// (the commands behind it in the worker's queue run); the import goes on,
// and a later try takes it when it comes -- a library 25 s away was thrown
// away each time, fetched again, never loaded. A try after one given up asks
// again beside it (a server back from a hang answered it at once; waiting on
// the stalled request alone took 60 s), the first answer taken; the new
// request failing is the try's failure (a 404 read as "no answer").
export const LIB_WAIT = 20000;
const libs = new Map(); // href -> { n: failures, pending, started }
function start(href, st) {
  const at = st.n ? `${href}${href.includes('?') ? '&' : '?'}r=${st.n}` : href;
  st.out = (st.out || 0) + 1;
  const p = import(at);
  p.then(() => { st.out--; }, () => { st.out--; });
  return p;
}
export function loadLib(url, what, ms = LIB_WAIT) {
  const href = String(url);
  let st = libs.get(href);
  if (!st) { st = { n: 0, pending: null, started: 0 }; libs.set(href, st); }
  const now = Date.now();
  if (!st.pending) {
    st.started = now;
    const p = start(href, st).catch((err) => { if (st.pending === p) { st.pending = null; st.n++; } throw err; });
    st.pending = p;
  } else if (st.gaveUp && !st.done && (st.out < 2 || (st.out < 3 && now - st.started > 3 * ms) || (st.out < 8 && now - st.started > 15 * ms * 2 ** Math.max(0, st.out - 3)))) { // (stalled ones: 3, then one more after 15x the wait, doubling, 8 at most -- one a minute had no end; none more, and a server back later was never asked)
    // (given up on before: a new request beside the old one -- one at most: each
    // try's stalled request held one of the 6 a browser keeps per host, and
    // after 6 tries nothing from the site loaded; both stalled, one more each
    // 3 x LIB_WAIT, or the library waited on sockets that never settled)
    st.gaveUp = false; st.n++; st.started = now;
    const old = st.pending, again = start(href, st);
    const p = new Promise((res, rej) => { old.then(res, () => {}); again.then(res, rej); });
    p.catch(() => { if (st.pending === p) { st.pending = null; st.n++; } });
    st.pending = p;
  }
  const p = st.pending;
  p.then(() => { st.done = true; }, () => {});
  return new Promise((res, rej) => {
    const t = ms === Infinity ? 0 : setTimeout(() => { if (st.pending === p) st.gaveUp = true; rej(new Error(`${what} could not be loaded (no answer in ${Math.round(ms / 1000)} s) — try again`)); }, ms);
    p.then((m) => { clearTimeout(t); res(m); }, (err) => { clearTimeout(t); rej(new Error(`${what} could not be loaded (${err && err.message ? err.message.split('\n')[0] : 'failed'}) — try again`)); });
  });
}
