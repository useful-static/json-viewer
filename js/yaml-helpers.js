// json.place YAML piece helpers, started by the PAGE and handed to the
// document worker (js/worker.js) as message ports: a large YAML document
// converts in pieces side by side, the worker one piece, each helper
// (js/yaml-piece-worker.js) another. Started here, a helper's module loads
// through the page's event loop, which is idle while the worker converts;
// started by the worker, the loads waited behind its conversion (~0.9 s on
// json.place, against ~0.1-0.17 s from the page).
export const PIECES_MIN = 1048576; // a YAML text this long converts in pieces
const HELPERS = Math.max(0, Math.min(4, ((self.navigator && self.navigator.hardwareConcurrency) || 2) - 1));

const started = new WeakSet();
// (once per worker; every later call is a no-op)
export function startYamlHelpers(worker) {
  if (started.has(worker) || typeof Worker === 'undefined') return;
  started.add(worker);
  const ports = [];
  for (let i = 0; i < HELPERS; i++) {
    let w;
    try { w = new Worker(new URL('./yaml-piece-worker.js', import.meta.url), { type: 'module' }); } catch { break; }
    const ch = new MessageChannel();
    w.postMessage({ port: ch.port1 }, [ch.port1]);
    // (a helper whose module will not load: the worker stops asking it)
    w.addEventListener('error', (e) => { e.preventDefault(); worker.postMessage({ cmd: 'helperFailed', index: i }); });
    ports.push(ch.port2);
  }
  if (ports.length) worker.postMessage({ cmd: 'helpers', ports }, ports);
}

// for a 'parse' or 'load' message to the worker: start the helpers when it
// may be a large YAML document (a URL's size is not known before its bytes)
export function maybeStartYamlHelpers(worker, cmd, data) {
  if (!data.yaml) return;
  const size = cmd === 'parse' ? data.text.length : data.file ? data.file.size : data.url ? Infinity : 0;
  if (size >= PIECES_MIN) startYamlHelpers(worker);
}
