/* useful-static shared site switcher — canonical source: https://github.com/useful-static/theme
 * Vendored verbatim into each site (with switcher.css). Do not edit a site's
 * copy: edit here, then re-sync every site in one engagement (see README.md).
 *
 * The top-left org/tool mark + site name is ONE control that opens a dropdown of
 * the released family. The current site's row is marked and links home (./).
 *
 *   <span id="siteswitch"></span>
 *   Switcher.mount(document.getElementById('siteswitch'), 'cad.place');
 *
 * or, with no script of the page's own, <span id="siteswitch"
 * data-us-site="cad.place" data-us-home="/"></span> (mountAll, below).
 *
 * The family list. The one source is https://known.name/family.json, so a site
 * is listed or unlisted with one deploy of known.name. Each page uses, in order:
 * the list cached in this browser (localStorage, up to a day old, refreshed in
 * the background when older), else the BUILT-IN list below (first visit,
 * offline, known.name unreachable or refused by the page's CSP). The fetch sends
 * no cookies and no referrer. The list is DATA only: domains, names and SVG path
 * data, each checked against a strict pattern and drawn with DOM calls, never
 * innerHTML, so a bad file cannot put markup in any page. Links are https://
 * to the listed domain only.
 *
 * Open: hover (mouse, short grace), tap/click (touch), focus + Enter/Space/Down.
 * A press on a menu that hover opened keeps it open; the next press closes it.
 * Close: Esc (wherever the focus is), click/tap outside, tabbing out, choosing a
 * row. The mark stays visible at every width; the name carries the `title` class
 * so a site may fold just the name.
 */
(function () {
  "use strict";
  var FAMILY_URL = "https://known.name/family.json";
  var CACHE_KEY = "us.family";
  var MAX_AGE = 864e5; // a day
  var SVGNS = "http://www.w3.org/2000/svg";

  /* the built-in list, in the family.json shape: the released family, in order.
     Marks are 24-viewBox strokes in the accent; known.name is the org mark (the
     red square + three white bars, filled). Keep it equal to family.json at each
     theme release (check-family.py --vendored checks every built-in site is in
     the published list). */
  var BUILTIN = { version: 1, sites: [
    { domain: "cad.place", name: "CAD Place", mark: { viewBox: "0 0 24 24", paths: [
      { d: "M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5z" }, { d: "M3.5 7.25L12 12l8.5-4.75M12 12v9.5" }] } },
    { domain: "json.place", name: "JSON Place", mark: { viewBox: "0 0 24 24", paths: [
      { d: "M9 3c-2.5 0-3.5 1.2-3.5 3.2v2.3c0 1.3-.8 2.2-2 2.5 1.2.3 2 1.2 2 2.5v2.3C5.5 19.8 6.5 21 9 21" },
      { d: "M15 3c2.5 0 3.5 1.2 3.5 3.2v2.3c0 1.3.8 2.2 2 2.5-1.2.3-2 1.2-2 2.5v2.3c0 1.8-1 3-3.5 3" }] } },
    { domain: "ocr.place", name: "OCR Place", mark: { viewBox: "0 0 24 24", paths: [
      { d: "M3 8V4.5A1.5 1.5 0 0 1 4.5 3H8M16 3h3.5A1.5 1.5 0 0 1 21 4.5V8M21 16v3.5a1.5 1.5 0 0 1-1.5 1.5H16M8 21H4.5A1.5 1.5 0 0 1 3 19.5V16" },
      { d: "M7.5 9h9M7.5 12h9M7.5 15h5" }] } },
    { domain: "pcb.place", name: "PCB Place", mark: { viewBox: "0 0 24 24", paths: [
      { d: "M8.5 7h7A1.5 1.5 0 0 1 17 8.5v7a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 7 15.5v-7A1.5 1.5 0 0 1 8.5 7z" },
      { d: "M9 7V4M15 7V4M9 20v-3M15 20v-3M7 9H4M7 15H4M20 9h-3M20 15h-3" }] } },
    { domain: "ruler.free", name: "Ruler", mark: { viewBox: "0 0 24 24", paths: [
      { d: "M3.5 7h17A1.5 1.5 0 0 1 22 8.5v7a1.5 1.5 0 0 1-1.5 1.5h-17A1.5 1.5 0 0 1 2 15.5v-7A1.5 1.5 0 0 1 3.5 7z" },
      { d: "M6 7v4M10 7v3M14 7v4M18 7v3" }] } },
    { domain: "known.name", name: "Useful Static", mark: { viewBox: "0 0 64 64", paths: [
      { d: "M18 4h28a14 14 0 0 1 14 14v28a14 14 0 0 1-14 14H18A14 14 0 0 1 4 46V18A14 14 0 0 1 18 4z", fill: "#e5484d" },
      { d: "M18 44V20h6v24zM30 44V28h6v16zM42 44V14h6v30z", fill: "#fff" }] } }
  ] };

  /* a family list, checked: null unless every field is what the switcher draws */
  var DOMAIN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;
  var NAME = /^[A-Za-z0-9 .&'-]{1,40}$/;
  var PATHD = /^[MmLlHhVvCcSsQqTtAaZz0-9\s,.\-]{1,2000}$/;
  var VIEWBOX = { "0 0 24 24": 1, "0 0 64 64": 1 };
  var FILL = { "#e5484d": 1, "#fff": 1 };
  /* a string the table lists itself: "constructor" is on every object */
  function listed(table, k) { return typeof k === "string" && Object.prototype.hasOwnProperty.call(table, k); }
  function check(f) {
    if (!f || f.version !== 1 || !Array.isArray(f.sites) || f.sites.length < 1 || f.sites.length > 24) return null;
    var seen = {}, out = [];
    for (var i = 0; i < f.sites.length; i++) {
      var s = f.sites[i], m = s && s.mark;
      if (!s || typeof s.domain !== "string" || !DOMAIN.test(s.domain) || seen[s.domain]) return null;
      if (typeof s.name !== "string" || !NAME.test(s.name)) return null;
      if (!m || !listed(VIEWBOX, m.viewBox) || !Array.isArray(m.paths) || m.paths.length < 1 || m.paths.length > 8) return null;
      var paths = [];
      for (var j = 0; j < m.paths.length; j++) {
        var p = m.paths[j];
        if (!p || typeof p.d !== "string" || !PATHD.test(p.d)) return null;
        if (p.fill !== undefined && !listed(FILL, p.fill)) return null;
        paths.push(p.fill ? { d: p.d, fill: p.fill } : { d: p.d });
      }
      seen[s.domain] = 1;
      out.push({ domain: s.domain, name: s.name, mark: { viewBox: m.viewBox, paths: paths } });
    }
    return { version: 1, sites: out };
  }

  function readCache() {
    try {
      var c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
      var f = c && check(c.family);
      return f ? { family: f, at: +c.at || 0 } : null;
    } catch (e) { return null; }
  }
  function writeCache(f) {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), family: f })); } catch (e) { /* storage refused: the next page fetches again */ }
  }

  var cached = readCache();
  var family = cached ? cached.family : check(BUILTIN);
  var listeners = [];
  var fetching = null;
  function bySite(d) { for (var i = 0; i < family.sites.length; i++) if (family.sites[i].domain === d) return family.sites[i]; return null; }

  /* a copy stamped later than now (the clock was ahead once) is not fresh */
  function fresh() { var age = cached ? Date.now() - cached.at : -1; return age >= 0 && age < MAX_AGE; }
  /* refresh from known.name when there is no fresh copy; every mounted switcher
     redraws its rows when the list changes */
  function refresh() {
    if (fetching || fresh() || typeof fetch !== "function") return fetching;
    fetching = fetch(FAMILY_URL, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        var f = check(j);
        if (!f) return;
        writeCache(f);
        cached = { family: f, at: Date.now() };
        var changed = JSON.stringify(f) !== JSON.stringify(family);
        family = f;
        if (changed) listeners.slice().forEach(function (fn) { fn(); });
      })
      .catch(function () { /* unreachable or refused: keep the list we have */ });
    return fetching;
  }

  function markSvg(site, cls) {
    var svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", cls);
    svg.setAttribute("viewBox", site.mark.viewBox);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    site.mark.paths.forEach(function (p) {
      var path = document.createElementNS(SVGNS, "path");
      path.setAttribute("d", p.d);
      if (p.fill) { path.setAttribute("fill", p.fill); path.setAttribute("stroke", "none"); }
      svg.appendChild(path);
    });
    return svg;
  }
  function span(cls, text) { var s = document.createElement("span"); s.className = cls; s.textContent = text; return s; }
  function caret() {
    var svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "siteswitch-caret");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    var p = document.createElementNS(SVGNS, "path");
    p.setAttribute("d", "M6 9l6 6 6-6");
    svg.appendChild(p);
    return svg;
  }

  function mount(container, current, home) {
    if (!container || container.classList.contains("siteswitch")) return;
    /* the trigger draws the site's own mark even when the list does not carry it
       (a site unlisted after this copy was made keeps its brand) */
    var self = bySite(current) || BUILTIN.sites.filter(function (s) { return s.domain === current; })[0];
    if (!self) {
      /* a site newer than this copy's built-in list: mount once known.name's list has it */
      var p = refresh();
      if (p) p.then(function () { if (bySite(current)) mount(container, current, home); });
      return;
    }
    container.classList.add("siteswitch");
    var trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "siteswitch-trigger";
    trigger.setAttribute("aria-haspopup", "true");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-label", current + ", switch site");
    trigger.appendChild(markSvg(self, "siteswitch-mark"));
    trigger.appendChild(span("sitename title", current));
    trigger.appendChild(caret());
    var menu = document.createElement("div");
    menu.className = "siteswitch-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Useful Static sites");
    menu.hidden = true;
    function fillRows() {
      while (menu.firstChild) menu.removeChild(menu.firstChild);
      family.sites.forEach(function (s) {
        var a = document.createElement("a");
        a.setAttribute("role", "menuitem");
        a.className = "siteswitch-row" + (s.domain === current ? " current" : "");
        a.href = s.domain === current ? (home || "./") : "https://" + s.domain + "/";
        a.appendChild(markSvg(s, "siteswitch-rowmark"));
        a.appendChild(span("siteswitch-rowname", s.name));
        a.appendChild(span("siteswitch-rowdomain", s.domain));
        if (s.domain === current) a.appendChild(span("siteswitch-here", "this site"));
        menu.appendChild(a);
      });
    }
    fillRows();
    container.appendChild(trigger);
    container.appendChild(menu);
    listeners.push(function () { fillRows(); if (isOpen()) place(); });
    refresh();

    var graceTimer = null;
    var pinned = false; /* opened by a press or a key, not by hover alone */
    /* the menu is position:fixed, placed under the trigger on each open: a bar
       whose row scrolls sideways (cad, pcb on a phone) clips an absolute menu
       to the bar's own 48 px, so the rows drew under the page and took no tap */
    function place() {
      var r = trigger.getBoundingClientRect(), vw = document.documentElement.clientWidth;
      var top = Math.round(r.bottom + 6);
      menu.style.top = top + "px";
      menu.style.maxHeight = Math.max(120, window.innerHeight - top - 12) + "px";
      menu.style.left = Math.round(Math.max(12, Math.min(r.left, vw - menu.offsetWidth - 12))) + "px";
    }
    function open() { clearTimeout(graceTimer); menu.hidden = false; place(); trigger.setAttribute("aria-expanded", "true"); container.classList.add("open"); }
    function close() { clearTimeout(graceTimer); pinned = false; menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); container.classList.remove("open"); }
    function isOpen() { return !menu.hidden; }
    function rows() { return [].slice.call(menu.querySelectorAll("a")); }

    /* a mouse is always over the trigger when it clicks, so hover has opened the
       menu already: that press keeps it open instead of closing it */
    function press() { if (isOpen() && pinned) close(); else { open(); pinned = true; } }
    trigger.addEventListener("click", function (e) { e.preventDefault(); press(); });
    /* hover opens for a mouse only; a short grace before it closes on leave */
    container.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") { if (isOpen()) clearTimeout(graceTimer); else open(); } });
    container.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse" && !pinned) { clearTimeout(graceTimer); graceTimer = setTimeout(close, 250); } });
    trigger.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) press(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); open(); pinned = true; var r = rows(); if (r.length) r[0].focus(); }
    });
    /* Esc closes the menu wherever the focus is (hover opens it without taking
       the focus), and only the menu: the page does not see that key */
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !isOpen() || e.defaultPrevented) return;
      e.preventDefault(); e.stopPropagation();
      var inside = menu.contains(document.activeElement);
      close();
      if (inside) trigger.focus();
    }, true);
    /* the focus went on to something else on the page: the menu would cover it */
    container.addEventListener("focusout", function (e) { if (e.relatedTarget && !container.contains(e.relatedTarget)) close(); });
    menu.addEventListener("keydown", function (e) {
      var r = rows(); var i = r.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); if (i < r.length - 1) r[i + 1].focus(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); if (i > 0) r[i - 1].focus(); else trigger.focus(); }
      else if (e.key === "Home") { e.preventDefault(); if (r.length) r[0].focus(); }
      else if (e.key === "End") { e.preventDefault(); if (r.length) r[r.length - 1].focus(); }
    });
    document.addEventListener("pointerdown", function (e) { if (!container.contains(e.target)) close(); });
    /* a fixed menu would part from its trigger when the bar row scrolls or the
       window changes size: close it instead */
    document.addEventListener("scroll", function (e) { if (isOpen() && !menu.contains(e.target)) close(); }, true);
    window.addEventListener("resize", function () { if (isOpen()) close(); });
    menu.addEventListener("click", function (e) { if (e.target.closest("a")) close(); });
  }

  /* a page with no script of its own (a help page; a site whose policy allows
     no inline script) names its site on the container, and it mounts itself:
       <span id="siteswitch" data-us-site="cad.place" data-us-home="/"></span>
     data-us-home is where "this site" goes (default ./, from a page below the
     home it must be /) */
  function mountAll() {
    var els = document.querySelectorAll("[data-us-site]");
    for (var i = 0; i < els.length; i++) mount(els[i], els[i].getAttribute("data-us-site"), els[i].getAttribute("data-us-home"));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mountAll); else mountAll();

  window.Switcher = {
    mount: mount, check: check, builtin: BUILTIN, url: FAMILY_URL,
    family: function () { return family; },
    has: function (domain) { return !!bySite(domain); }
  };
})();
