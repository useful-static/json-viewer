// json.place "working" line: a load that takes a while says so in the status
// bar ("opening big.json · 48.2 MB…", aria-busy), but only after `ms`, so a
// quick one never flickers. done() puts the line back as it was -- unless
// something (the loaded document's stats) wrote a new one meanwhile. `bar`
// (the page's loader: #loadbar) is shown for the same span.
export function busyAfter(el, label, ms = 150, bar = null) {
  const before = el.textContent;
  let shown = false;
  const timer = setTimeout(() => {
    shown = true;
    el.textContent = label;
    el.setAttribute('aria-busy', 'true');
    if (bar) bar.hidden = false;
  }, ms);
  return function done() {
    clearTimeout(timer);
    if (!shown) return;
    el.removeAttribute('aria-busy');
    if (bar) bar.hidden = true;
    if (el.textContent === label) el.textContent = before;
  };
}
