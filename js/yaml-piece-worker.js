// json.place YAML piece worker: one of the helpers js/worker.js converts a
// large YAML document with, a piece each, side by side (yaml.js yamlSplit,
// yamlJoin). Started by the page (js/yaml-helpers.js), which sends { port }:
// the worker's end of a channel. On the port, { id, job, maxLen } (yaml.js
// pieceJob) -> { id, conv }: runPieceJob's answer for the piece (a
// conversion, src's arrays transferred, or its pieces), or { id, error }.
import { loadYaml, yamlDocument, runPieceJob } from './yaml.js';

// (the library loaded and run once, before a piece comes -- asked again by
// the next piece if it failed or was given up on: set once, a helper whose
// load was slow never converted a piece all session)
let ready = null;
// (no give-up of its own: the worker's deadline says a helper is slow, and a
// retry per piece stalled one more request each -- a failure, as a 404, is
// asked again)
const warm = () => (ready ||= loadYaml(Infinity).then((Y) => { yamlDocument(Y, '- a: 1\n  b: [x, 2]\n'); return Y; }, (err) => { ready = null; throw err; }));
warm().catch(() => {}); // (a failure here is the first piece's answer, not an uncaught rejection)

self.onmessage = (e) => {
  const port = e.data.port;
  if (!port) return;
  port.onmessage = async (m) => {
    const { id, job, maxLen = Infinity } = m.data;
    try {
      const Y = await warm(), t0 = performance.now();
      const conv = runPieceJob(Y, job, maxLen);
      conv.ms = Math.round(performance.now() - t0); // (the perf probe)
      port.postMessage({ id, conv }, conv.src ? [conv.src.start.buffer, conv.src.end.buffer, conv.src.key.buffer] : []);
    } catch (err) {
      port.postMessage({ id, error: String(err && err.message || err) });
    }
  };
};
