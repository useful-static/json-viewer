// json.place YAML piece worker: one of the helpers js/worker.js converts a
// large YAML document with, a piece each, side by side (yaml.js yamlSplit,
// yamlJoin). Started by the page (js/yaml-helpers.js), which sends { port }:
// the worker's end of a channel. On the port, { id, text, opts } ->
// { id, conv }: yamlDocument's answer for the piece (src's arrays
// transferred), or { id, error }.
import { loadYaml, yamlDocument } from './yaml.js';

// (the library loaded and run once, before a piece comes)
const ready = loadYaml().then((Y) => { yamlDocument(Y, '- a: 1\n  b: [x, 2]\n'); return Y; });

self.onmessage = (e) => {
  const port = e.data.port;
  if (!port) return;
  port.onmessage = async (m) => {
    const { id, text, opts } = m.data;
    try {
      const Y = await ready, t0 = performance.now();
      const conv = yamlDocument(Y, text, Infinity, opts);
      conv.ms = Math.round(performance.now() - t0); // (the perf probe)
      port.postMessage({ id, conv }, [conv.src.start.buffer, conv.src.end.buffer, conv.src.key.buffer]);
    } catch (err) {
      port.postMessage({ id, error: String(err && err.message || err) });
    }
  };
};
