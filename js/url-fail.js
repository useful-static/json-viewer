// Why a URL fetch failed, in the page's words. A readable HTTP status means
// the host sent CORS, so that failure is not described as a missing header.
// (an address or message of 100 KB: the card printed all of it, twice)
const short = (s, n = 200) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
export async function urlFailText(url, err, env = globalThis) {
  const msg = String(err && err.message || err);
  const net = msg === 'Failed to fetch' || /NetworkError|Load failed/i.test(msg);
  const full = url;
  url = short(String(url));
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
  return answered
    ? `Warning: ${host} answered but would not let this page read the file (no CORS: it — or an address it redirected to — must send Access-Control-Allow-Origin). The file may also not be there. ${drop}`
    : `could not fetch ${url}: ${host} did not answer (it may be down, or the address is wrong).`;
}
