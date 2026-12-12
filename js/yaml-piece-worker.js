// json.place YAML piece worker: one of the helpers js/worker.js converts a
// large YAML document with, a piece each, side by side (yaml.js yamlSplit,
// yamlJoin). { id, text, opts } -> { id, conv }: yamlDocument's answer for
// the piece (src's arrays transferred), or { id, error }; { warm } loads
// the library first and says { warmed }.
import { loadYaml, yamlDocument } from './yaml.js';

self.onmessage = async (e) => {
  const { id, text, opts } = e.data;
  // (warm: the library loaded and run once, before a piece comes)
  if (e.data.warm) { yamlDocument(await loadYaml(), '- a: 1\n  b: [x, 2]\n'); self.postMessage({ warmed: true }); return; }
  try {
    const Y = await loadYaml(), t0 = performance.now();
    const conv = yamlDocument(Y, text, Infinity, opts);
    conv.ms = Math.round(performance.now() - t0); // (the perf probe)
    self.postMessage({ id, conv }, [conv.src.start.buffer, conv.src.end.buffer, conv.src.key.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  }
};
