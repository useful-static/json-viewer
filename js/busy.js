// json.place "working" line: a load that takes a while says so in the status
// bar ("opening big.json · 48.2 MB…", aria-busy), but only after `ms`, so a
// quick one never flickers. done() puts the line back as it was -- unless
// something (the loaded document's stats) wrote a new one meanwhile. `bar`
// (the page's loader: #loadbar) is shown for the same span.
// Several at once (a schema asked for, then a search typed): the line shows
// the latest still running, and the last one done puts back the line from
// before the first -- each keeping its own "before" restored the other's
// label, and the line said "inferring the schema…" for good.
const lines = new WeakMap(); // el -> { base, shown: [{ label, bar }] }
export function busyAfter(el, label, ms = 150, bar = null) {
  let st = lines.get(el);
  if (!st) { st = { base: '', shown: [] }; lines.set(el, st); }
  const me = { label, bar };
  let shown = false;
  const timer = setTimeout(() => {
    shown = true;
    // (the line as it is, unless it is one of ours: what to put back)
    if (!st.shown.some((s) => s.label === el.textContent)) st.base = el.textContent;
    st.shown.push(me);
    el.textContent = label;
    el.setAttribute('aria-busy', 'true');
    if (bar) bar.hidden = false;
  }, ms);
  return function done() {
    clearTimeout(timer);
    if (!shown) return;
    shown = false;
    const ours = el.textContent === label;
    st.shown.splice(st.shown.indexOf(me), 1);
    if (st.shown.length) {
      const top = st.shown[st.shown.length - 1];
      if (ours) el.textContent = top.label;
      if (bar && !st.shown.some((s) => s.bar === bar)) bar.hidden = true;
      return;
    }
    el.removeAttribute('aria-busy');
    if (bar) bar.hidden = true;
    // (put back unsaid: a live status line read the stats again after each "validating…", "running jq…" -- the result is what is new)
    if (ours && !el.getAttribute) el.textContent = st.base; /* (no element's attributes: a test's stand-in) */
    else if (ours) { const prev = el.getAttribute('aria-live'); el.setAttribute('aria-live', 'off'); el.textContent = st.base; setTimeout(() => { if (prev == null) el.removeAttribute('aria-live'); else el.setAttribute('aria-live', prev); }, 0); }
  };
}
