// A helper worker -- Validate's, Repair's, jq's -- started, and handed over
// once it has said its first message: its file came. Not in `ms`: said, and
// the worker left to come, for the next try to take -- ended there, a file 23 s
// away was asked for again each time, never loaded. The next try also asks at
// a new address (?r=N): the browser holds the same one behind a stalled
// request, and a server back from a hang answers the new one at once. The
// first to come is taken, the others ended.
const kept = new Map(); // href -> { n, out: [workers on their way], ready, wait, gaveUp }

// got(err) or got(null, worker); err: 'no answer', or the worker's own error.
// Returns a function that stops waiting (the worker comes still, for the next).
export function lateWorker(url, ms, got, Make = globalThis.Worker) {
  const href = String(url);
  let st = kept.get(href);
  if (!st) { st = { n: 0, out: [], ready: null, wait: null, gaveUp: false }; kept.set(href, st); }
  if (st.ready) { const w = st.ready; st.ready = null; w.onmessage = w.onerror = null; got(null, w); return () => {}; }
  const wait = st.wait = { got, t: setTimeout(() => { if (st.wait !== wait) return; st.wait = null; st.gaveUp = true; st.n++; got(new Error('no answer')); }, ms) };
  if (!st.out.length || st.gaveUp) {
    // (three on their way at most: the oldest is the nearest to coming, a new one finds a server that is back)
    if (st.out.length > 2) end(st.out.splice(1, 1)[0]);
    st.gaveUp = false;
    let w = null;
    try { w = new Make(st.n ? `${href}?r=${st.n}` : href, { type: 'module' }); } catch (err) { clearTimeout(wait.t); st.wait = null; got(err); return () => {}; }
    st.out.push(w);
    w.onmessage = () => {
      for (const x of st.out) if (x !== w) end(x);
      st.out = []; w.onmessage = w.onerror = null;
      if (!st.wait) { st.ready = w; w.onerror = () => { if (st.ready === w) st.ready = null; }; return; }
      const { got: f, t } = st.wait; clearTimeout(t); st.wait = null; f(null, w);
    };
    w.onerror = (e) => {
      if (e.preventDefault) e.preventDefault();
      end(w); st.out = st.out.filter((x) => x !== w); st.n++;
      // (an older one failing is not this try's failure, while its own is on its way)
      if (!st.wait || st.wait.w !== w) return;
      const { got: f, t } = st.wait; clearTimeout(t); st.wait = null; f(new Error((e && e.message) || ''));
    };
    wait.w = w;
  } else wait.w = st.out[st.out.length - 1];
  return () => { if (st.wait === wait) { clearTimeout(wait.t); st.wait = null; } };
}
function end(w) { w.onmessage = w.onerror = null; w.terminate(); }
