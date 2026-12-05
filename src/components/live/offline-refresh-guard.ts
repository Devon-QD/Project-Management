/**
 * Keep a page refresh from replacing the app with the browser's offline
 * page (1.22.1).
 *
 * When Next.js cannot fetch a page refresh, it falls back to loading the
 * whole page; offline, that leaves the browser's "no internet" page where
 * the app was, and nothing on it catches up when the network is back. Live
 * updates call router.refresh() while online, but Next.js runs refreshes
 * one at a time behind server actions, so one can still start after the
 * network drops, or be running when it does.
 *
 * This holds such a refresh (a request for the page already open) while the
 * browser is offline and sends it once it is back online, or sends it again
 * if the network dropped while it ran. Every other request, including
 * prefetches, server actions and moves to another page, is left alone.
 */

type FetchFn = typeof fetch;

const FLAG = "__pmTuOfflineRefreshGuard";

function headerOf(input: RequestInfo | URL, init: RequestInit | undefined, name: string) {
  const fromInit = init?.headers ? new Headers(init.headers).get(name) : null;
  if (fromInit !== null) return fromInit;
  return typeof Request !== "undefined" && input instanceof Request ? input.headers.get(name) : null;
}

/** A Next.js refresh of the page already open (not a prefetch or a move). */
export function isPageRefreshRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  here: { pathname: string; search: string; origin: string }
): boolean {
  if (headerOf(input, init, "rsc") !== "1") return false;
  if (headerOf(input, init, "next-router-prefetch")) return false;
  if (headerOf(input, init, "next-action")) return false;
  let url: URL;
  try {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    url = new URL(raw, here.origin);
  } catch {
    return false;
  }
  if (url.origin !== here.origin) return false;
  url.searchParams.delete("_rsc");
  const current = new URL(`${here.pathname}${here.search}`, here.origin);
  return url.pathname === current.pathname && url.search === current.search;
}

/** Resolves when the browser is online (now, or on its next `online`). */
function backOnline(signal: AbortSignal | null | undefined): Promise<void> {
  if (navigator.onLine !== false) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const done = () => {
      window.removeEventListener("online", done);
      signal?.removeEventListener("abort", aborted);
      resolve();
    };
    const aborted = () => {
      window.removeEventListener("online", done);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    window.addEventListener("online", done);
    signal?.addEventListener("abort", aborted, { once: true });
  });
}

/** Wrap window.fetch once (safe to call again). */
export function installOfflineRefreshGuard() {
  if (typeof window === "undefined" || typeof window.fetch !== "function") return;
  const w = window as unknown as Record<string, unknown>;
  if (w[FLAG]) return;
  w[FLAG] = true;
  const original: FetchFn = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isPageRefreshRequest(input, init, window.location)) return original(input, init);
    const signal = init?.signal;
    await backOnline(signal);
    try {
      return await original(input, init);
    } catch (err) {
      // The network went while it ran: send it again once it is back.
      if (navigator.onLine !== false || signal?.aborted) throw err;
      await backOnline(signal);
      return original(input, init);
    }
  };
}
