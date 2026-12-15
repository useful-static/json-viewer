// json.place start check (a classic script, before the app's modules): a
// module that failed to load or link -- a file of another version, served
// while an update arrived, or one that failed -- left the page looking
// ready and doing nothing, and saying nothing. Said, with a way out.
(function () {
  function show() {
    if (window.__jpStarted || document.getElementById('bootfail')) return;
    var p = document.createElement('p');
    p.id = 'bootfail'; p.className = 'updatenote'; p.setAttribute('role', 'alert');
    p.textContent = 'json.place could not start: some of its files did not load, or are from another version (an update may be arriving). ';
    var b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Reload';
    b.addEventListener('click', function () { location.reload(); });
    p.appendChild(b);
    (document.body || document.documentElement).appendChild(p);
  }
  // (a module's SyntaxError -- an export another version lacks -- reaches the
  // window; a module file that failed to load, its script element: caught
  // on the way down)
  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'SCRIPT' && t.type === 'module') { show(); return; }
    if (e instanceof ErrorEvent && /\.m?js(?:[?#]|$)/.test(e.filename || '') && /SyntaxError|does not provide an export|Failed to fetch dynamically imported module/i.test(String(e.message))) show();
  }, true);
})();
