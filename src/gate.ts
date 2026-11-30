export interface KeyFromUrlOptions {
  param?: string;
  storageKey?: string;
}

/**
 * The access key from `?pinpoint=<key>`, remembered in localStorage so later visits need no
 * parameter; `?pinpoint=off` forgets it. The parameter is removed from the address bar so the key
 * does not end up in screenshots or shared links.
 */
export function readKeyFromUrl(options: KeyFromUrlOptions = {}): string | null {
  const param = options.param ?? "pinpoint";
  const storageKey = options.storageKey ?? "pinpoint-key";
  const url = new URL(window.location.href);
  const given = url.searchParams.get(param);
  if (given !== null) {
    url.searchParams.delete(param);
    window.history.replaceState(window.history.state, "", url);
    try {
      if (given === "" || given === "off") localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, given);
    } catch {
      return given && given !== "off" ? given : null;
    }
  }
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
}
