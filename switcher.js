/* useful-static shared site switcher — canonical source: https://github.com/useful-static/theme
 * Vendored verbatim into each site (with switcher.css). Do not edit a site's
 * copy: edit here, then re-sync every site in one engagement (see README.md).
 *
 * The top-left org/tool mark + site name is ONE control that opens a dropdown of
 * the live family. Inline SVG marks + same-origin links only — nothing loads from
 * another origin. The current site's row is marked and links home (./).
 *
 *   <span id="siteswitch"></span>
 *   Switcher.mount(document.getElementById('siteswitch'), 'cad.place');
 *
 * or, with no script of the page's own, <span id="siteswitch"
 * data-us-site="cad.place" data-us-home="/"></span> (mountAll, below).
 *
 * Open: hover (mouse, short grace), tap/click (touch), focus + Enter/Space/Down.
 * Close: Esc, click/tap outside, choosing a row. The mark stays visible at every
 * width; the name carries the `title` class so a site may fold just the name.
 */
(function () {
  "use strict";
  /* the canonical marks (the known.name hub draws ruler + cad; json + pcb in the
     same stroke style). known.name is the org mark: the red square + three bars. */
  var MARKS = {
    "cad.place": '<path d="M12 2.5l8.5 4.75v9.5L12 21.5l-8.5-4.75v-9.5z"/><path d="M3.5 7.25L12 12l8.5-4.75M12 12v9.5"/>',
    "json.place": '<path d="M9 3c-2.5 0-3.5 1.2-3.5 3.2v2.3c0 1.3-.8 2.2-2 2.5 1.2.3 2 1.2 2 2.5v2.3C5.5 19.8 6.5 21 9 21"/><path d="M15 3c2.5 0 3.5 1.2 3.5 3.2v2.3c0 1.3.8 2.2 2 2.5-1.2.3-2 1.2-2 2.5v2.3c0 1.8-1 3-3.5 3"/>',
    "mytax.place": '<path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    "ocr.place": '<path d="M3 8V4.5A1.5 1.5 0 0 1 4.5 3H8M16 3h3.5A1.5 1.5 0 0 1 21 4.5V8M21 16v3.5a1.5 1.5 0 0 1-1.5 1.5H16M8 21H4.5A1.5 1.5 0 0 1 3 19.5V16"/><path d="M7.5 9h9M7.5 12h9M7.5 15h5"/>',
    "pcb.place": '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M9 7V4M15 7V4M9 20v-3M15 20v-3M7 9H4M7 15H4M20 9h-3M20 15h-3"/>',
    "ruler.free": '<rect x="2" y="7" width="20" height="10" rx="1.5"/><path d="M6 7v4M10 7v3M14 7v4M18 7v3"/>',
    "known.name": '<rect x="4" y="4" width="56" height="56" rx="14" fill="#e5484d" stroke="none"/><path d="M18 44V20h6v24zM30 44V28h6v16zM42 44V14h6v30z" fill="#fff" stroke="none"/>'
  };
  var NAMES = {
    "cad.place": "CAD Place", "json.place": "JSON Place", "mytax.place": "MyTax Place", "ocr.place": "OCR Place", "pcb.place": "PCB Place",
    "ruler.free": "Ruler", "known.name": "Useful Static"
  };
  /* the live family, in order */
  var SITES = ["cad.place", "json.place", "mytax.place", "ocr.place", "pcb.place", "ruler.free", "known.name"];

  function markSvg(domain, cls) {
    var vb = domain === "known.name" ? "0 0 64 64" : "0 0 24 24";
    return '<svg class="' + cls + '" viewBox="' + vb + '" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + MARKS[domain] + "</svg>";
  }

  function mount(container, current, home) {
    if (!container || !MARKS[current] || container.classList.contains("siteswitch")) return;
    container.classList.add("siteswitch");
    var trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "siteswitch-trigger";
    trigger.setAttribute("aria-haspopup", "true");
    trigger.setAttribute("aria-expanded", "false");
    trigger.setAttribute("aria-label", current + ", switch site");
    trigger.innerHTML = markSvg(current, "siteswitch-mark") +
      '<span class="sitename title">' + current + "</span>" +
      '<svg class="siteswitch-caret" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
    var menu = document.createElement("div");
    menu.className = "siteswitch-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Useful Static sites");
    menu.hidden = true;
    menu.innerHTML = SITES.map(function (d) {
      var href = d === current ? (home || "./") : "https://" + d + "/";
      var cur = d === current ? " current" : "";
      var here = d === current ? '<span class="siteswitch-here">this site</span>' : "";
      return '<a role="menuitem" class="siteswitch-row' + cur + '" href="' + href + '">' +
        markSvg(d, "siteswitch-rowmark") +
        '<span class="siteswitch-rowname">' + NAMES[d] + "</span>" +
        '<span class="siteswitch-rowdomain">' + d + "</span>" + here + "</a>";
    }).join("");
    container.appendChild(trigger);
    container.appendChild(menu);

    var graceTimer = null;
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
    function close() { clearTimeout(graceTimer); menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); container.classList.remove("open"); }
    function isOpen() { return !menu.hidden; }
    function rows() { return [].slice.call(menu.querySelectorAll("a")); }

    trigger.addEventListener("click", function (e) { e.preventDefault(); isOpen() ? close() : open(); });
    /* hover opens for a mouse only; a short grace before it closes on leave */
    container.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse") open(); });
    container.addEventListener("pointerleave", function (e) { if (e.pointerType === "mouse") graceTimer = setTimeout(close, 250); });
    trigger.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); isOpen() ? close() : open(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); open(); var r = rows(); if (r.length) r[0].focus(); }
      else if (e.key === "Escape") { close(); }
    });
    menu.addEventListener("keydown", function (e) {
      var r = rows(); var i = r.indexOf(document.activeElement);
      if (e.key === "Escape") { e.preventDefault(); close(); trigger.focus(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); if (i < r.length - 1) r[i + 1].focus(); }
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

  window.Switcher = { mount: mount, sites: SITES, marks: MARKS, names: NAMES };
})();