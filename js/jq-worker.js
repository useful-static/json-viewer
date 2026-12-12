// json.place jq worker: runs a jq filter (jq-web, vendored) off the page
// thread. jq on a large document takes seconds -- 11 s on 60 MB -- and on the
// page it froze everything, with no way to stop it; here the page stays live
// and Stop ends the run by ending this worker.
// in:  { id, text, filter }   out: { id, out } | { id, error }
let jq = null;
self.onmessage = async (e) => {
  const { id, text, filter } = e.data;
  try {
    if (!jq) jq = (await import('../vendor/jq.mjs')).default;
    const out = await jq.raw(text, filter);
    self.postMessage({ id, out: typeof out === 'string' ? out : JSON.stringify(out, null, 2) });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
