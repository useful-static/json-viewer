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
  function mode() { var s = stored(); return MODES.indexOf(s) >= 0 ? s : "auto"; }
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
  }
  function set(m) {
    try { if (m === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, m); } catch (e) {}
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

  window.Theme = { key: KEY, mode: mode, resolve: resolve, set: set, mount: mount,
    cycle: function () { set(next(mode())); } };
  if (!EMBED) apply(); /* boot before paint; an embedded instance's host sets the theme */
})();