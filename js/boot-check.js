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
    p.textContent = 'json.place could not start: some of its files did not load, or are from another version (an update may be arriving). ';
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Reload';
    b.addEventListener('click', function () { location.reload(); });
    p.appendChild(b);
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
    var t = setInterval(function () { if (window.__jpStarted || document.getElementById('bootfail')) { clearInterval(t); if (pressed && window.__jpStarted && !document.getElementById('bootfail')) { p.textContent = 'json.place is ready — press the button again'; setTimeout(function () { p.remove(); }, 5000); } else p.remove(); } }, 250);
  }
  var pressed = false;
  setTimeout(waiting, 1500);
  document.addEventListener('click', function (e) { if (!window.__jpStarted && e.target && e.target.closest && e.target.closest('button, [role="button"], a[href], select')) { pressed = true; waiting(); } }, true);
  // (module scripts run before load; a moment more for a slow one)
  window.addEventListener('load', function () { setTimeout(show, 1500); });
})();
