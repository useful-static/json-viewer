/* useful-static shared theme — canonical source: https://github.com/useful-static/theme
 * Vendored verbatim into each site (theme.css + theme.js). Do not edit a site's
 * copy: edit here, then re-sync every site in one engagement (see README.md).
 *
 * A blocking classic script for <head>, so the theme resolves before first paint:
 *   <link rel="stylesheet" href="theme.css">
 *   <script src="theme.js" data-key="cadv.theme"></script>
 * data-key is the site's own localStorage key (separate origins never collide).
 * Once the DOM is ready, wire the toggle:  Theme.mount(document.getElementById("themebtn"));
 *
 * Three modes, one behaviour: auto (follow the system, live) / light / dark.
 * The cycle is auto -> light -> dark -> auto. The glyph is fixed width and the
 * tooltip says what auto currently resolves to.
 */
(function () {
  "use strict";
  var KEY = (document.currentScript && document.currentScript.getAttribute("data-key")) || "theme";
  var root = document.documentElement;
  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: light)") : null;
  var MODES = ["auto", "light", "dark"];
  var GLYPH = { auto: "A", light: "\u2600", dark: "\u263E" }; /* A, sun, moon */
  var GROUND = { light: "#f4f5f7", dark: "#0f1115" };
  var mounted = [];
  /* An embedded instance (?embed=1) defers to its host page: the host sets
     data-theme, so this script neither boots nor follows the system here. */
  var EMBED = new URLSearchParams(location.search).get("embed") === "1";

  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  var held = null; /* the choice, for this page only, where the browser refuses to store it */
  function mode() { var s = held || stored(); return MODES.indexOf(s) >= 0 ? s : "auto"; }
  function systemLight() { return !!(mq && mq.matches); }
  function resolve(m) { return m === "auto" ? (systemLight() ? "light" : "dark") : m; }
  function next(m) { return MODES[(MODES.indexOf(m) + 1) % MODES.length]; }

  function render(btn) {
    var m = mode();
    btn.textContent = GLYPH[m];
    var s = "Theme: " + m + (m === "auto" ? " (system: " + resolve(m) + ")" : "") + " — click for " + next(m);
    btn.setAttribute("aria-label", s);
    btn.title = s;
  }
  function apply() {
    var m = mode();
    if (m === "auto") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", m);
    /* the resolved mode, so a site's mode-specific CSS keys off one attribute
       (auto included) instead of duplicating rules across a media query */
    root.setAttribute("data-theme-resolved", resolve(m));
    var meta = document.querySelector('meta[name="theme-color"]:not([media])');
    if (meta) meta.setAttribute("content", GROUND[resolve(m)]);
    for (var i = 0; i < mounted.length; i++) render(mounted[i]);
    /* for a page that draws in the theme's colours itself (a canvas) */
    document.dispatchEvent(new CustomEvent("themechange", { detail: { mode: m, resolved: resolve(m) } }));
  }
  function set(m) {
    try { if (m === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, m); held = null; } catch (e) { held = m; }
    apply();
  }
  function mount(btn) {
    if (!btn || mounted.indexOf(btn) >= 0) return;
    mounted.push(btn);
    btn.classList.add("theme-toggle");
    btn.addEventListener("click", function () { set(next(mode())); });
    render(btn);
  }
  if (!EMBED && mq && mq.addEventListener) mq.addEventListener("change", function () { if (mode() === "auto") apply(); });
  /* chosen in another tab of this site (key null: its storage was cleared) */
  if (!EMBED) window.addEventListener("storage", function (e) { if (e.key === KEY || e.key === null) { held = null; apply(); } });

  /* ---- The bar's right end: the family's global controls ----
   * Every page of every site ends its top bar with the same three controls, in
   * this order:   theme  ·  ?  ·  full screen
   * The page declares the group and its help; this script supplies the rest and
   * fixes the order, so a change here reaches every site:
   *   <div id="hdend" data-us-globals>
   *     <button data-us="help">?</button>              the site's own help, wired by it
   *     <a data-us="help" href="about.html">?</a>      or a help / about page
   *   </div>
   * The theme toggle is made here unless the group holds one (data-us="theme").
   * A site whose full screen does more than the page's marks its own button
   * data-us="fullscreen"; otherwise the page itself goes full screen here. The
   * full-screen button is hidden where the browser has no Fullscreen API (an
   * iPhone) or the frame forbids it. Nothing else belongs in the group. */
  var FS_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fs-on" d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>' +
    '<path class="fs-off" d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/></svg>';
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsApi() {
    var e = document.documentElement, en = document.fullscreenEnabled;
    if (en === undefined) en = document.webkitFullscreenEnabled;
    return !!(e.requestFullscreen || e.webkitRequestFullscreen) && en !== false;
  }
  function fsSync(b) {
    var on = !!fsElement(), s = on ? "Exit full screen" : "Full screen";
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", s);
    b.title = s;
  }
  function make(kind) {
    var b = document.createElement("button");
    b.type = "button";
    b.setAttribute("data-us", kind);
    return b;
  }
  function globals(box) {
    /* an embedded instance has no bar: the host page owns the chrome, and the
       site lays its own controls over its view */
    if (!box || EMBED || box.getAttribute("data-us-mounted")) return;
    box.setAttribute("data-us-mounted", "1");
    box.classList.add("us-globals");
    var pick = function (k) { return box.querySelector('[data-us="' + k + '"]'); };
    var t = pick("theme") || box.querySelector(".theme-toggle") || make("theme");
    t.setAttribute("data-us", "theme");
    mount(t);
    var h = pick("help");
    if (h) {
      if (!h.textContent.trim()) h.textContent = "?";
      if (!h.getAttribute("aria-label") && !h.title) { h.setAttribute("aria-label", "Help"); h.title = "Help"; }
    }
    var f = pick("fullscreen");
    if (!f) {
      f = make("fullscreen");
      f.hidden = !fsApi();
      f.addEventListener("click", function () {
        var e = document.documentElement;
        var p = fsElement() ? (document.exitFullscreen || document.webkitExitFullscreen).call(document)
          : (e.requestFullscreen || e.webkitRequestFullscreen).call(e);
        if (p && p.catch) p.catch(function () { fsSync(f); }); /* refused: the button says so */
      });
      document.addEventListener("fullscreenchange", function () { fsSync(f); });
      document.addEventListener("webkitfullscreenchange", function () { fsSync(f); });
      fsSync(f);
    }
    if (!f.querySelector("svg")) f.innerHTML = FS_SVG;
    var order = [t, h, f];
    for (var i = 0; i < order.length; i++) if (order[i]) { order[i].classList.add("us-global"); box.appendChild(order[i]); }
  }
  /* ---- The family's shared keys ----
   * ? presses the page's help control, wherever it is: a help box opens or
   * closes, a help link goes to its page. A page never binds ? itself. Not
   * while typing in a field, not with Ctrl / Alt / Cmd, once per press, and not
   * when the page has already used the key (defaultPrevented). */
  function typing(t) {
    if (!t || !t.tagName) return false;
    if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
    return t.tagName === "INPUT" && !/^(button|checkbox|color|file|image|radio|range|reset|submit)$/.test(t.type);
  }
  window.addEventListener("keydown", function (e) {
    if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || typing(e.target)) return;
    var h = document.querySelector('[data-us-globals] [data-us="help"]');
    if (!h || !h.getClientRects().length) return;
    e.preventDefault();
    if (!e.repeat) h.click();
  });
  function mountAll() {
    var boxes = document.querySelectorAll("[data-us-globals]");
    for (var i = 0; i < boxes.length; i++) globals(boxes[i]);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAll);
  else mountAll();

  window.Theme = { key: KEY, mode: mode, resolve: resolve, set: set, mount: mount, globals: globals,
    cycle: function () { set(next(mode())); } };
  if (!EMBED) apply(); /* boot before paint; an embedded instance's host sets the theme */
})();