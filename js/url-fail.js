// Why a URL fetch failed, in the page's words. A readable HTTP status means
// the host sent CORS, so that failure is not described as a missing header.
// (an address or message of 100 KB: the card printed all of it, twice)
const short = (s, n = 200) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// The host of an address on this device or its local network (loopback,
// private and link-local ranges, CGNAT, .local/.internal/.lan/.home.arpa, a
// name with no dot), else null; null too when the page is itself served from
// such an address. A link's ?src= there made the visitor's browser send a GET
// into their own network on page open, unasked.
// (and 198.18/15 benchmarking, 224/4 multicast, 240/4 reserved with the broadcast address)
const V4_PRIVATE = [[127, 0, 8], [10, 0, 8], [172, 16, 12], [192, 168, 16], [169, 254, 16], [100, 64, 10], [0, 0, 8], [198, 18, 15], [224, 0, 4], [240, 0, 4]];
function v4Private(a) {
  const n = ((a[0] << 24) >>> 0) + (a[1] << 16) + (a[2] << 8) + a[3];
  return V4_PRIVATE.some(([x, y, bits]) => (n >>> (32 - bits)) === ((((x << 24) >>> 0) + (y << 16)) >>> (32 - bits)));
}
function privateName(h) {
  h = h.toLowerCase().replace(/\.+$/, ''); // ("localhost.." too)
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  if (v4) return v4Private(v4.slice(1).map(Number));
  if (h.startsWith('[')) {
    const a = h.slice(1, -1);
    // (an IPv4 address inside: mapped ::ffff:, the old compatible ::, NAT64 64:ff9b::)
    // (and SIIT ::ffff:0:, 6to4 2002:hhhh:hhhh::)
    const in4 = /^(?:::ffff:|::ffff:0:|::|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(a) || /^2002:([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/.exec(a);
    if (in4) { const hi = parseInt(in4[1], 16), lo = parseInt(in4[2], 16); return v4Private([hi >> 8, hi & 255, lo >> 8, lo & 255]); }
    // (by the first group's 4 digits: fc::1 is 00fc::, not fc00::/7; fe80::/10
    // link-local, fec0::/10 the old site-local)
    return a === '::1' || a === '::' || /^f[cd][0-9a-f]{2}:/.test(a) || /^fe[89a-f][0-9a-f]:/.test(a);
  }
  // (.corp, .home, .intranet, .private: no such public domains, an office's or a home router's own names -- RFC 6762, appendix G)
  return !h.includes('.') || /(?:^|\.)(?:localhost|localdomain|local|internal|intranet|private|corp|home|lan|home\.arpa)$/.test(h);
}
// an address as a message shows it: its password masked, cut to n
// (and its direction controls as %-escapes: a link's U+202E turned the page's own words around in its card)
const USERINFO = /^((?:(?:[a-z][a-z0-9+.-]*:)?\/\/)?[^/?#@:]*):[^/?#]*@/i; // (to the last @ before the path, as a URL reads it: "user:p@ss@host" showed "@ss")
// (the password alone masked: for a caller that cuts the address before showing it -- cut first, "user:sec ret@" showed "user:sec…")
// (a user name alone, after a scheme's //, masked whole: a token is sent as one -- http://ghp_…@host showed it in the
// card. Without // left: "me@example.com" is no address's)
const USERONLY = /^([a-z][a-z0-9+.-]*:\/\/)[^/?#:]+@/i; // (to the last @ before the path: a@b@host showed b)
const mask = (s) => s.replace(USERINFO, '$1:…@').replace(USERONLY, '$1…@');
export const maskUrl = (url) => mask(String(url));
export const shownUrl = (url, n = 200) => short(String(url).replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, (c) => encodeURIComponent(c)).replace(USERINFO, '$1:…@').replace(USERONLY, '$1…@') /* (with no scheme too: a link's user:pw@host) */, n);

export function localTarget(url, pageHref) {
  let u, page;
  try { u = new URL(url, pageHref); page = new URL(pageHref); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.origin === page.origin || privateName(page.hostname)) return null;
  return privateName(u.hostname) ? u.host : null;
}
export async function urlFailText(url, err, env = globalThis) {
  const msg = String(err && err.message || err);
  const net = msg === 'Failed to fetch' || /NetworkError|Load failed/i.test(msg);
  const full = url;
  // (a password in it not shown: the card read "could not fetch http://user:pw@…", as Insight masks it)
  url = shownUrl(url);
  // (fetched, then not opened -- its gzip damaged, its size past the limit:
  // "could not fetch" said the server failed)
  if (/^(not a gzip|the gzip file|document is too large|not a text file|the server sent a web page)/.test(msg)) return `fetched ${url}, but could not open it: ${short(msg, 300)}`;
  if (!net) return `could not fetch ${url}: ${short(msg.split(full).join('the address'), 300)}`;
  const loc = env.location;
  let host = null;
  try {
    const u = new URL(full, loc.href);
    // (file:, data:, blob: ... a page cannot fetch a file: URL at all, and the
    // others are this page's own: none is a site that did not answer)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return u.protocol === 'file:'
        ? `could not fetch ${url}: a web page cannot read files by a file: link. Open the file from this device instead (Open, or drop it here).`
        : `could not fetch ${url}: the browser would not read this ${u.protocol} link.`;
    }
    if (u.origin !== loc.origin) host = u.host;
    // (an http: address from an https: page, loopback aside: the browser
    // blocks it before it is sent -- "did not answer" was wrong)
    if (loc.protocol === 'https:' && u.protocol === 'http:' && !/^(?:(?:.+\.)?localhost\.?|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(u.hostname)) {
      return `could not fetch ${url}: the browser blocks an http:// address from this https:// page (mixed content). Use its https:// address, or download the file and drop it here.`;
    }
  } catch {
    return `could not fetch ${url}: not a URL`;
  }
  if (env.navigator && env.navigator.onLine === false) {
    return `could not fetch ${url}: this device is offline. Open a file from this device, or try again when online.`;
  }
  // (an answer that is a redirect, the address not followed to its end: a
  // loop said as "did not answer" though the server answered 21 times)
  const redirected = async () => {
    try {
      const timeout = typeof env.AbortSignal?.timeout === 'function' ? { signal: env.AbortSignal.timeout(8000) } : {};
      const r = await env.fetch(full, { redirect: 'manual', cache: 'no-store', credentials: 'omit', ...timeout }); // (cors: no-cors takes no manual redirect)
      return r.type === 'opaqueredirect' || (r.status >= 300 && r.status < 400);
    } catch { return false; }
  };
  // (only when followed they lead nowhere -- a loop, or to an address the
  // browser does not fetch: a redirect to a site without CORS is that site's
  // refusal, said as such; asked only then, no request more when it answered)
  const loop = `could not fetch ${url}: ${host || 'the site'} answered with a redirect, and where it leads could not be fetched (a site that is down, a redirect loop or too many, or an address the browser does not fetch) — check the address`;
  const followed = async () => {
    try {
      const timeout = typeof env.AbortSignal?.timeout === 'function' ? { signal: env.AbortSignal.timeout(8000) } : {};
      await env.fetch(full, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', ...timeout });
      return true;
    } catch { return false; }
  };
  if (!host) {
    if (!(await redirected())) return `could not fetch ${url}: this site did not answer. Check the connection, then try again.`;
    return (await followed()) ? `Warning: this site redirected to another that would not let this page read the file (no CORS: the address it redirected to must send Access-Control-Allow-Origin). Download the file and drop it here.` : loop;
  }
  const drop = 'Download the file and drop it here.';
  if (env.crossOriginIsolated) {
    return `Warning: this page could not read the file from ${host}. The file is not there, the site does not let other web pages load it `
      + `(no CORS: ${host} must send Access-Control-Allow-Origin), or it did not answer. The browser does not say which. ${drop}`;
  }
  const answered = await followed();
  if (!answered && (await redirected())) return loop;
  // (a redirect to data: or another scheme fails both probes -- the manual one
  // too -- and read as "did not answer" from a host that had answered; the
  // host's own root answering says the address, not the host, led nowhere)
  if (!answered) {
    let up = false;
    try {
      const timeout = typeof env.AbortSignal?.timeout === 'function' ? { signal: env.AbortSignal.timeout(8000) } : {};
      await env.fetch(new URL(full, loc.href).origin + '/', { method: 'HEAD', mode: 'no-cors', cache: 'no-store', credentials: 'omit', ...timeout });
      up = true;
    } catch { /* (down) */ }
    // (not known to be a redirect: a dropped connection fails the same way)
    if (up) return `could not fetch ${url}: ${host} answers, but this address failed — the connection was dropped, or it redirected to an address the browser does not fetch. Check the address.`;
  }
  return answered
    ? `Warning: ${host} answered but would not let this page read the file (no CORS: it — or an address it redirected to — must send Access-Control-Allow-Origin). The file may also not be there. ${drop}`
    : `could not fetch ${url}: ${host} did not answer (it may be down, or the address is wrong).`;
}
