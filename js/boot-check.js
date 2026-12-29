// json.place start check (a classic script, before the app's modules): an
// app that did not start -- a module that failed to load or link (a file of
// another version, served while an update arrived), theme.js missing, an
// error at the top of main.js -- left the page looking ready and doing
// nothing, and saying nothing. Said, with a way out.
// (by whether main.js ran to its end -- it sets __jpStarted -- once the page
// has loaded, not by the errors seen: an extension's SyntaxError put this
// over a page that worked, and theme.js's ReferenceError was not caught)
(function () {
  function show() {
    if (window.__jpStarted || document.getElementById('bootfail')) return;
    var w = document.getElementById('bootwait'); if (w) w.remove();
    var p = document.createElement('p');
    p.id = 'bootfail'; p.className = 'updatenote'; p.setAttribute('role', 'alert');
    // (a browser without what the app needs -- Worker, WebAssembly: said as
    // that; "files did not load" offered a Reload that could not help)
    // (only what it cannot run without: without WebAssembly it runs, slower)
    var lacks = ['Worker', 'Promise'].filter(function (k) { return !(k in window); });
    // (JavaScript modules, which the app is made of: a browser without them was told its files did not load, and offered a Reload)
    if (!(window.HTMLScriptElement && 'noModule' in HTMLScriptElement.prototype)) lacks.unshift('JavaScript modules');
    if (lacks.length) { p.textContent = 'json.place cannot run in this browser: it lacks ' + lacks.join(', ') + ' — open it in a current browser.'; (document.body || document.documentElement).appendChild(p); return; }
    // (offline: the copy kept on this device is what failed -- "an update may be arriving" sent them to Reload, which read it again)
    var off = navigator.onLine === false, kept = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
    p.textContent = off && kept
      ? 'json.place could not start: the copy kept on this device for offline use is damaged or incomplete — connect to the internet and reload. '
      : 'json.place could not start: some of its files did not load, or are from another version (an update may be arriving). ';
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Reload';
    b.addEventListener('click', function () { location.reload(); });
    p.appendChild(b);
    // (a way out of a damaged offline copy: served from it on a slow network,
    // Reload read the same files again, for good. The app's offline copy
    // dropped -- its caches, its service worker -- and the page from the
    // network; the shelf, in IndexedDB, kept. Kept again on the next visit)
    if (kept && !off && window.caches) {
      var f = document.createElement('button');
      f.type = 'button'; f.textContent = 'Reload from the network';
      f.title = 'drops this device\'s offline copy of json.place (not your shelf) and loads it again';
      f.addEventListener('click', function () {
        f.disabled = true;
        var done = function () { location.reload(); };
        Promise.all([
          navigator.serviceWorker.getRegistration().then(function (r) { return r && r.unregister(); }), /* (this page's own: another app's worker on the origin was dropped too) */
          caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k.indexOf('jp-app-') === 0; }).map(function (k) { return caches.delete(k); })); })
        ]).then(done, done);
      });
      p.appendChild(document.createTextNode(' '));
      p.appendChild(f);
    }
    (document.body || document.documentElement).appendChild(p);
  }
  // (still loading -- a slow first visit, 20 s on a slow line: the page
  // looked ready and its buttons did nothing, unsaid. Said after a moment, or
  // at once when one is pressed; gone when the app starts)
  function waiting() {
    // (loaded, not started: failed -- the failure note is coming; "starting" stood 13 ms before it)
    if (window.__jpStarted || document.readyState === 'complete' || document.getElementById('bootfail') || document.getElementById('bootwait') || !document.body) return;
    var p = document.createElement('p');
    p.id = 'bootwait'; p.className = 'updatenote'; p.setAttribute('role', 'status');
    p.textContent = 'json.place is starting — its files are still loading';
    document.body.appendChild(p);
    // (a press while it loaded did nothing -- the app started with no document, unsaid: said, to press again)
    var t = setInterval(function () { if (window.__jpStarted || document.getElementById('bootfail')) { clearInterval(t); if (pressed && window.__jpStarted && !document.getElementById('bootfail')) { p.textContent = 'json.place is ready — ' + pressed + ' again'; setTimeout(function () { p.remove(); }, 5000); } else p.remove(); } }, 250);
  }
  var pressed = ''; // (what was done too early, in the note's words)
  setTimeout(waiting, 1500);
  document.addEventListener('click', function (e) { if (!window.__jpStarted && e.target && e.target.closest && e.target.closest('button, [role="button"], a[href], select')) { pressed = 'press the button'; waiting(); } }, true);
  // (the same press by key -- Ctrl/Cmd+Enter in the box, Enter in the address box -- was not said)
  document.addEventListener('keydown', function (e) {
    if (window.__jpStarted || e.key !== 'Enter' || e.isComposing || !e.target) return;
    var keys = e.target.id === 'emptyurl' ? 'press Enter' : e.target.id === 'paste' && (e.ctrlKey || e.metaKey) ? 'press Ctrl/Cmd+Enter' : '';
    if (keys) { pressed = keys; waiting(); }
  }, true);
  // (a file dropped before the app took drops was the browser's: held, and said. Not once the start failed)
  ['dragover', 'drop'].forEach(function (n) {
    document.addEventListener(n, function (e) {
      if (window.__jpStarted || document.getElementById('bootfail') || !e.dataTransfer || [].indexOf.call(e.dataTransfer.types, 'Files') < 0) return;
      e.preventDefault();
      if (n === 'drop') { pressed = 'drop the file'; waiting(); }
    });
  });
  // (typed into the box before the app ran: no other copy of it -- a reload, the failure note's too, dropped it unasked.
  // main.js takes __jpTyped as its own from its start on; pasted, the clipboard has it still, as there)
  document.addEventListener('input', function (e) {
    if (window.__jpStarted || !e.target || e.target.id !== 'paste') return;
    if (!e.target.value) window.__jpTyped = false; else if (e.inputType && !/^insertFrom(?:Paste|Drop)/.test(e.inputType)) window.__jpTyped = true;
  }, true);
  window.addEventListener('beforeunload', function (e) { if (!window.__jpStarted && window.__jpTyped) { e.preventDefault(); e.returnValue = ''; } });
  // (module scripts run before load; a moment more for a slow one)
  window.addEventListener('load', function () { setTimeout(show, 1500); });
})();
