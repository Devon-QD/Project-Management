// @vitest-environment jsdom
/**
 * The shared live stream across a drop (1.20.0): talk pushes reach
 * listeners, the browser going offline drops the stream at once (an open
 * stream can sit there while pushes are lost), coming back online
 * reconnects without waiting for the backoff, and the first hello after a
 * gap is a resync so every surface refetches what it missed.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { LiveMessage } from "@/components/live/live-connection";

class FakeEventSource {
  static all: FakeEventSource[] = [];
  readonly OPEN = 1;
  readyState = 0;
  closed = false;
  onerror: (() => void) | null = null;
  private handlers = new Map<string, ((ev: { data: string }) => void)[]>();

  constructor(readonly url: string) {
    FakeEventSource.all.push(this);
  }

  addEventListener(type: string, fn: (ev: { data: string }) => void) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), fn]);
  }

  /** The server sends an event on this connection. */
  push(type: string, data: unknown) {
    if (type === "hello") this.readyState = 1;
    for (const fn of this.handlers.get(type) ?? []) fn({ data: JSON.stringify(data) });
  }

  close() {
    this.closed = true;
    this.readyState = 2;
  }
}

const latest = () => FakeEventSource.all[FakeEventSource.all.length - 1]!;
const messages: LiveMessage[] = [];
const types = () => messages.map((m) => m.type);

beforeAll(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", FakeEventSource);
  // The poll fallback while the stream is down: the network is gone.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    })
  );
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => "visible",
  });
  const { subscribeLive } = await import("@/components/live/live-connection");
  subscribeLive((m) => messages.push(m));
});

afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("live connection", () => {
  it("passes talk pushes on, drops the stream when offline and resyncs when back", () => {
    expect(FakeEventSource.all).toHaveLength(1);
    latest().push("hello", { seq: 5 });
    // First connect: nothing was missed, so no resync.
    expect(types()).toContain("hello");
    expect(types()).not.toContain("resync");
    expect(document.documentElement.dataset.liveStatus).toBe("sse");

    latest().push("talk", {
      kind: "comment",
      projectId: "p1",
      taskId: "t1",
      actorId: "u1",
      forMe: false,
    });
    expect(messages.at(-1)).toEqual({
      type: "talk",
      talk: { kind: "comment", projectId: "p1", taskId: "t1", actorId: "u1", forMe: false },
    });

    // Online again while the stream is open: nothing to do.
    window.dispatchEvent(new Event("online"));
    expect(FakeEventSource.all).toHaveLength(1);

    // The browser says the network is gone: drop the stream now.
    const first = latest();
    window.dispatchEvent(new Event("offline"));
    expect(first.closed).toBe(true);
    expect(document.documentElement.dataset.liveStatus).toBe("poll");

    // Back online: reconnect at once, not after the backoff.
    messages.length = 0;
    window.dispatchEvent(new Event("online"));
    expect(FakeEventSource.all).toHaveLength(2);
    latest().push("hello", { seq: 9 });
    expect(types()).toEqual(expect.arrayContaining(["hello", "resync"]));
    expect(document.documentElement.dataset.liveStatus).toBe("sse");
  });

  it("starts afresh when back online while a retry is still connecting", () => {
    window.dispatchEvent(new Event("offline"));
    const before = FakeEventSource.all.length;
    // The backoff retry starts while still offline and hangs.
    vi.advanceTimersByTime(60_000);
    expect(FakeEventSource.all.length).toBeGreaterThan(before);
    const hanging = latest();
    expect(hanging.readyState).toBe(0);

    messages.length = 0;
    window.dispatchEvent(new Event("online"));
    expect(hanging.closed).toBe(true);
    const fresh = latest();
    expect(fresh).not.toBe(hanging);
    fresh.push("hello", { seq: 12 });
    expect(types()).toContain("resync");
  });
});
