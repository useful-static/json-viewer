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
// (need: a name the library exports -- answered with an empty or another
// script, which imports well, it failed later in the engine's own words, for good)
export const LIB_WAIT = 20000;
const libs = new Map(); // href -> { n: failures, pending, started }
function start(href, st) {
  const at = st.n ? `${href}${href.includes('?') ? '&' : '?'}r=${st.n}` : href;
  st.out = (st.out || 0) + 1;
  const p = import(at);
  p.then(() => { st.out--; }, () => { st.out--; });
  return p.then((m) => right(m, st));
}
function right(m, st) {
  if (st.need && m[st.need] === undefined) throw new Error('its file came back empty or as another one');
  return m;
}
// (every type a browser runs as a script: text/jscript imported fine, said as "not a script")
const JS_TYPE = /^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|text\/javascript1\.[0-5]|text\/(?:jscript|livescript))$/i;
export function loadLib(url, what, ms = LIB_WAIT, need = null) {
  const href = String(url);
  let st = libs.get(href);
  if (!st) { st = { n: 0, pending: null, started: 0, need }; libs.set(href, st); }
  const now = Date.now();
  if (!st.pending) {
    st.started = now;
    const p = start(href, st).catch((err) => { if (st.pending === p) { st.pending = null; st.n++; } throw err; });
    st.pending = p;
  } else if (st.gaveUp && !st.done && !st.probing && st.out < 3) { // (an import after a check answered can stall too: 3 out at most)
    // (given up on before: the file asked for again beside the stalled import
    // -- by a fetch, ended at the wait: a stalled one ends and lets go its
    // connection (each stalled import held one of the 6 a browser keeps per
    // host: after 6, nothing from the site loaded), and the try after asks
    // again (a cap on imports left a server back later never asked). Answered,
    // the file is imported -- from the cache the fetch filled)
    st.gaveUp = false; st.n++; st.started = now;
    const at = `${href}${href.includes('?') ? '&' : '?'}r=${st.n}`;
    // (its own bound, past the try's -- the try says "no answer", not the
    // abort's words; with no wait, LIB_WAIT; with no AbortController the check
    // is let go, not waited on: a stalled one left every later try unasked)
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    let fail = null;
    const gone = new Promise((_, rej) => { fail = rej; });
    const timer = setTimeout(() => { if (ac) ac.abort(); st.probing = false; fail(new Error('no answer')); }, ms === Infinity ? LIB_WAIT : ms); // (at the try's own wait: a second past it kept the check out, and the retry after a server came back failed)
    st.probing = true;
    const again = Promise.race([gone, fetch(at, ac ? { signal: ac.signal } : {}).catch((err) => { if (err && err.name !== 'AbortError') err.network = true; throw err; }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })])
      .finally(() => { clearTimeout(timer); st.probing = false; })
      .then(() => { st.out = (st.out || 0) + 1; const q = import(at); q.then(() => { st.out--; }, () => { st.out--; }); return q.then((m) => right(m, st)); });
    const old = st.pending;
    let oldDone = false;
    old.then(() => { oldDone = true; }, () => { oldDone = true; });
    const p = new Promise((res, rej) => { old.then(res, () => {}); again.then(res, rej); });
    // (the check failed, the first import still out: it stays the one waited
    // on, and the next try checks again -- not a new import beside it)
    p.catch(() => { if (st.pending !== p) return; if (!oldDone) { st.pending = old; st.gaveUp = true; } else { st.pending = null; st.n++; } });
    st.pending = p;
  }
  const p = st.pending;
  p.then(() => { st.done = true; }, () => {});
  return new Promise((res, rej) => {
    const t0 = Date.now();
    const t = ms === Infinity ? 0 : setTimeout(() => { if (st.pending === p) st.gaveUp = true; rej(new Error(`${what} could not be loaded (no answer in ${Math.round(ms / 1000)} s) — try again`)); }, ms);
    p.then((m) => { clearTimeout(t); res(m); }, (err) => { clearTimeout(t); {
      // (a fetch that failed -- offline, or the site not answering -- said as
      // such, not as the browser's "Failed to fetch dynamically imported module")
      const m = err && err.message ? err.message.split('\n')[0] : 'failed';
      // (the words of an error the browser gave -- a 404, a syntax error -- read
      // online as "offline": only offline, or a check that failed on the network)
      const net = (typeof navigator !== 'undefined' && navigator.onLine === false && /fetch|import|network/i.test(m) && !(err && err.name === 'SyntaxError')) || (err && err.network); // (a kept file that does not parse -- cut short -- is no "not kept")
      if (err && (err.name === 'AbortError' || err.message === 'no answer')) { rej(new Error(`${what} could not be loaded (no answer in ${Math.round((ms === Infinity ? LIB_WAIT : ms) / 1000)} s) — try again`)); return; }
      const say = (n, words) => rej(new Error(n ? `${what} could not be fetched — offline, or the site is not answering, and it was not kept from an earlier visit — try again once online` : `${what} could not be loaded (${words}) — try again`));
      // (an import that failed to fetch -- no reason given, the URL in the
      // browser's words: a refused connection read as a 404 -- asked once,
      // bounded: no answer at all is the offline wording, an answer its status)
      if (net || !/fetch|import/i.test(m) || typeof fetch !== 'function') { say(net, m); return; }
      const ac2 = typeof AbortController === 'function' ? new AbortController() : null;
      // (within the caller's own wait: past it the answer came 3 s after a 2 s wait)
      const left = ms === Infinity ? 3000 : Math.min(3000, ms - (Date.now() - t0));
      if (left <= 0) { say(false, m); return; }
      const t2 = setTimeout(() => { if (ac2) ac2.abort(); }, left);
      fetch(href, { cache: 'no-store', ...(ac2 ? { signal: ac2.signal } : {}) })
        .then((r) => { if (r.body && r.body.cancel) r.body.cancel().catch(() => {}); const ct = (r.headers.get('content-type') || '').split(';')[0].trim(); say(false, !r.ok ? `HTTP ${r.status}` : ct && !JS_TYPE.test(ct) ? `served as ${ct}, not a script` : m); }, (e) => say(!(e && e.name === 'AbortError'), m))
        .finally(() => clearTimeout(t2));
    } });
  });
}
