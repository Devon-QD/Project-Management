// @vitest-environment jsdom
/**
 * A page refresh that runs while the browser is offline waits for the
 * network instead of failing (Next.js would load the whole page and leave
 * the browser's offline page in place of the app). Other requests are
 * untouched (1.22.1).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  installOfflineRefreshGuard,
  isPageRefreshRequest,
} from "@/components/live/offline-refresh-guard";

let online = true;
const calls: string[] = [];
let failNext = false;
const ok = () => new Response("ok");

beforeAll(() => {
  window.history.replaceState(null, "", "/projects/p1/tasks?task=t1");
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  window.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    calls.push(url);
    if (failNext) {
      failNext = false;
      throw new TypeError("Failed to fetch");
    }
    return ok();
  }) as typeof fetch;
  installOfflineRefreshGuard();
});

afterAll(() => {
  vi.restoreAllMocks();
});

beforeEach(() => {
  online = true;
  failNext = false;
  calls.length = 0;
});

const RSC = { headers: { rsc: "1", "next-router-state-tree": "x" } };
const here = `${location.origin}/projects/p1/tasks?task=t1&_rsc=abc`;
const settled = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function goOnline() {
  online = true;
  window.dispatchEvent(new Event("online"));
}

describe("which requests are page refreshes", () => {
  const loc = { pathname: "/projects/p1/tasks", search: "?task=t1", origin: "http://x.test" };
  it("is the open page's RSC fetch, not a prefetch, action or another page", () => {
    expect(isPageRefreshRequest("http://x.test/projects/p1/tasks?task=t1&_rsc=1", RSC, loc)).toBe(true);
    expect(isPageRefreshRequest(new URL("http://x.test/projects/p1/tasks?task=t1&_rsc=1"), RSC, loc)).toBe(true);
    expect(
      isPageRefreshRequest("http://x.test/projects/p1/tasks?task=t1&_rsc=1", { headers: { ...RSC.headers, "next-router-prefetch": "1" } }, loc)
    ).toBe(false);
    expect(
      isPageRefreshRequest("http://x.test/projects/p1/tasks?task=t1", { headers: { ...RSC.headers, "next-action": "abc" } }, loc)
    ).toBe(false);
    expect(isPageRefreshRequest("http://x.test/projects/p2/tasks?_rsc=1", RSC, loc)).toBe(false);
    expect(isPageRefreshRequest("http://x.test/projects/p1/tasks?task=t1", {}, loc)).toBe(false);
    expect(isPageRefreshRequest("http://other.test/projects/p1/tasks?task=t1&_rsc=1", RSC, loc)).toBe(false);
  });
});

describe("offline refresh guard", () => {
  it("passes a refresh straight through while online", async () => {
    await expect(window.fetch(here, RSC)).resolves.toBeInstanceOf(Response);
    expect(calls).toEqual([here]);
  });

  it("holds a refresh that starts offline until the browser is back online", async () => {
    online = false;
    let done = false;
    const p = window.fetch(here, RSC).then((r) => {
      done = true;
      return r;
    });
    await settled();
    expect(calls).toEqual([]);
    expect(done).toBe(false);
    goOnline();
    await expect(p).resolves.toBeInstanceOf(Response);
    expect(calls).toEqual([here]);
  });

  it("sends a refresh again when the network went while it ran", async () => {
    failNext = true;
    const p = window.fetch(here, RSC);
    online = false; // the drop that made it fail
    await settled();
    expect(calls).toHaveLength(1);
    goOnline();
    await expect(p).resolves.toBeInstanceOf(Response);
    expect(calls).toHaveLength(2);
  });

  it("still fails a refresh that fails while online (a real error)", async () => {
    failNext = true;
    await expect(window.fetch(here, RSC)).rejects.toThrow("Failed to fetch");
  });

  it("gives up waiting when Next.js aborts the refresh (page unloading)", async () => {
    online = false;
    const ac = new AbortController();
    const p = window.fetch(here, { ...RSC, signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("leaves other requests alone while offline", async () => {
    online = false;
    failNext = true;
    await expect(window.fetch("/api/notifications?limit=20")).rejects.toThrow("Failed to fetch");
    await expect(
      window.fetch(here, { headers: { ...RSC.headers, "next-action": "abc" } })
    ).resolves.toBeInstanceOf(Response);
    expect(calls).toHaveLength(2);
  });
});
