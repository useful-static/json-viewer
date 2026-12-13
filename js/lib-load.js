// A vendored library, imported. A failed import is kept by the browser --
// its retry failed the same, the file not asked for again, until a reload --
// so a retry asks at a new URL (?r=N). An import that hangs (a server that
// never answers) is given up after LIB_WAIT: the command that waited fails,
// said, and the ones behind it in the worker's queue run.
export const LIB_WAIT = 20000;
const tries = new Map();
export function loadLib(url, what, ms = LIB_WAIT) {
  const href = String(url), n = tries.get(href) || 0;
  const at = n ? `${href}${href.includes('?') ? '&' : '?'}r=${n}` : href;
  return new Promise((res, rej) => {
    const fail = (why) => { tries.set(href, n + 1); rej(new Error(`${what} could not be loaded (${why}) — try again`)); };
    const t = setTimeout(() => fail(`no answer in ${Math.round(ms / 1000)} s`), ms);
    import(at).then((m) => { clearTimeout(t); res(m); }, (err) => { clearTimeout(t); fail(err && err.message ? err.message.split('\n')[0] : 'failed'); });
  });
}
