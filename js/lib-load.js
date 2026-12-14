// A vendored library, imported. A failed import is kept by the browser --
// its retry failed the same, the file not asked for again, until a reload --
// so after a failure the next try asks at a new URL (?r=N). An import that
// does not answer in LIB_WAIT is said, and the command that waited fails
// (the commands behind it in the worker's queue run); the import goes on,
// and a later try takes it when it comes -- a library 25 s away was thrown
// away each time, fetched again, never loaded. One still not answered after
// 3 x LIB_WAIT is asked for again beside it, the first of the two taken.
export const LIB_WAIT = 20000;
const libs = new Map(); // href -> { n: failures, pending, started }
function start(href, st) {
  const at = st.n ? `${href}${href.includes('?') ? '&' : '?'}r=${st.n}` : href;
  return import(at);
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
  } else if (now - st.started > 3 * ms && !st.done) {
    // (hung: a new request beside the old one)
    st.n++; st.started = now;
    const old = st.pending, again = start(href, st);
    const p = Promise.any([old, again]).catch((agg) => { if (st.pending === p) { st.pending = null; st.n++; } throw (agg.errors && agg.errors[agg.errors.length - 1]) || agg; });
    st.pending = p;
  }
  const p = st.pending;
  p.then(() => { st.done = true; }, () => {});
  return new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error(`${what} could not be loaded (no answer in ${Math.round(ms / 1000)} s) — try again`)), ms);
    p.then((m) => { clearTimeout(t); res(m); }, (err) => { clearTimeout(t); rej(new Error(`${what} could not be loaded (${err && err.message ? err.message.split('\n')[0] : 'failed'}) — try again`)); });
  });
}
