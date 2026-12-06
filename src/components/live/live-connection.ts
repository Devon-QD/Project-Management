"use client";

/**
 * One live connection per browser, not per tab.
 *
 * Browsers allow only 6 HTTP/1.1 connections per origin. Each tab used to
 * hold two EventSources (live + notifications), so a third tab left page
 * loads queued behind long-lived streams. Now a single "leader" tab (Web
 * Locks) holds /api/live/stream and relays messages to the other tabs over
 * BroadcastChannel. When the leader tab closes, the lock passes to another.
 *
 * Without Web Locks / BroadcastChannel every tab connects on its own (old
 * behaviour). If the stream fails, the leader polls with backoff, only
 * while some tab is visible.
 *
 * Task conversations (1.20.0) arrive as "talk" messages the moment they are
 * saved. When the stream comes back after a drop (or the network does), the
 * leader sends "resync" so every tab refetches what it shows: pushes are
 * not replayed, so that is how an offline tab catches up.
 */

import {
  parsePresencePush,
  type ProjectViewer,
} from "@/lib/live/presence-types";
import { parseImportPush, type ImportProgressPush } from "@/lib/live/import-types";
import { parseTalkMessage, type TalkMessage } from "@/lib/live/talk-types";
import { parseLiveEvent, type LiveEvent } from "@/lib/live/types";

export type LiveMessage =
  | { type: "change"; event: LiveEvent }
  | { type: "notify" }
  | { type: "hello"; seq: number }
  | { type: "status"; status: LiveStatus }
  /** Who else is on a project (1.13.0); the list never includes me. */
  | { type: "presence"; projectId: string; viewers: ProjectViewer[] }
  /** A comment, request, answer or notification was just saved (1.20.0). */
  | { type: "talk"; talk: TalkMessage }
  /** One of my schedule imports moved on (1.27.0). */
  | { type: "import"; job: ImportProgressPush }
  /** The stream is back after a gap: refetch, pushes may have been missed. */
  | { type: "resync" };

export type LiveStatus = "connecting" | "sse" | "poll";

type Listener = (msg: LiveMessage) => void;

const LOCK_NAME = "pm-tu-live-leader";
const CHANNEL_NAME = "pm-tu-live";
const POLL_MIN_MS = 5_000;
const POLL_MAX_MS = 30_000;
const RECONNECT_MS = 3_000;

type State = {
  started: boolean;
  listeners: Set<Listener>;
  channel: BroadcastChannel | null;
  status: LiveStatus;
  lastSeq: number;
};

const KEY = Symbol.for("pm-tu.live-connection");
type G = typeof globalThis & { [KEY]?: State };

const BROWSER_KEY = "pm-tu:presence-browser";
let fallbackBrowserId: string | null = null;

/**
 * One id per browser (localStorage, shared by its tabs). The live stream
 * sends it so the server keeps this browser's project presence fresh while
 * the stream is open (1.13.0).
 */
export function liveBrowserId(): string {
  try {
    let id = localStorage.getItem(BROWSER_KEY);
    if (!id || !/^[\w-]{6,64}$/.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem(BROWSER_KEY, id);
    }
    return id;
  } catch {
    fallbackBrowserId ??= `b-${Math.random().toString(36).slice(2, 14)}`;
    return fallbackBrowserId;
  }
}

function state(): State {
  const g = globalThis as G;
  if (!g[KEY]) {
    g[KEY] = {
      started: false,
      listeners: new Set(),
      channel: null,
      status: "connecting",
      lastSeq: 0,
    };
  }
  return g[KEY];
}

function deliver(msg: LiveMessage) {
  const st = state();
  if (msg.type === "change") st.lastSeq = Math.max(st.lastSeq, msg.event.seq);
  if (msg.type === "hello") st.lastSeq = Math.max(st.lastSeq, msg.seq);
  if (msg.type === "status") {
    st.status = msg.status;
    document.documentElement.dataset.liveStatus = msg.status;
  }
  for (const l of [...st.listeners]) {
    try {
      l(msg);
    } catch {
      /* listener errors never break the stream */
    }
  }
}

/** Leader: deliver locally and relay to follower tabs. */
function emit(msg: LiveMessage) {
  deliver(msg);
  try {
    state().channel?.postMessage(msg);
  } catch {
    /* channel closed */
  }
}

/** Runs until the page unloads (resolves never) — holds the stream. */
function runLeader(): Promise<void> {
  return new Promise<void>(() => {
    let es: EventSource | null = null;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let pollDelay = POLL_MIN_MS;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    // A tab that was a follower (it saw the old leader's stream) takes over
    // after a gap: its first hello is a resync for every tab.
    /** A stream was open before: the next hello follows a gap. */
    let hadStream = state().status !== "connecting";
    /** The stream dropped since the last hello (pushes may be missed). */
    let gap = hadStream;

    const poll = async () => {
      pollTimer = null;
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch(
            `/api/live/poll?since=${state().lastSeq}&b=${encodeURIComponent(liveBrowserId())}`,
            { cache: "no-store" }
          );
          if (res.ok) {
            const body = (await res.json()) as {
              seq?: number;
              events?: unknown[];
            };
            const first = state().lastSeq <= 0;
            for (const raw of body.events ?? []) {
              const event = parseLiveEvent(raw);
              if (!event) continue;
              // First catch-up only moves the cursor (no replay storm).
              if (first) state().lastSeq = Math.max(state().lastSeq, event.seq);
              else if (event.seq > state().lastSeq)
                emit({ type: "change", event });
            }
            if (typeof body.seq === "number")
              emit({ type: "hello", seq: body.seq });
            pollDelay = POLL_MIN_MS;
          } else {
            pollDelay = Math.min(POLL_MAX_MS, pollDelay * 2);
          }
        } catch {
          pollDelay = Math.min(POLL_MAX_MS, pollDelay * 2);
        }
      }
      if (!es) pollTimer = setTimeout(() => void poll(), pollDelay);
    };

    const startPolling = () => {
      emit({ type: "status", status: "poll" });
      if (!pollTimer) pollTimer = setTimeout(() => void poll(), pollDelay);
    };

    const connect = () => {
      reconnectTimer = null;
      try {
        es = new EventSource(
          `/api/live/stream?b=${encodeURIComponent(liveBrowserId())}`
        );
      } catch {
        es = null;
        startPolling();
        return;
      }
      es.addEventListener("hello", (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data) as {
            seq?: number;
          };
          if (typeof data.seq === "number")
            emit({ type: "hello", seq: data.seq });
        } catch {
          /* ignore */
        }
        if (pollTimer) {
          clearTimeout(pollTimer);
          pollTimer = null;
        }
        pollDelay = POLL_MIN_MS;
        emit({ type: "status", status: "sse" });
        if (hadStream && gap) emit({ type: "resync" });
        hadStream = true;
        gap = false;
      });
      es.addEventListener("talk", (ev) => {
        try {
          const talk = parseTalkMessage(JSON.parse((ev as MessageEvent).data));
          if (talk) emit({ type: "talk", talk });
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("import", (ev) => {
        try {
          const job = parseImportPush(JSON.parse((ev as MessageEvent).data));
          if (job) emit({ type: "import", job });
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("change", (ev) => {
        try {
          const event = parseLiveEvent(JSON.parse((ev as MessageEvent).data));
          if (event) emit({ type: "change", event });
        } catch {
          /* ignore */
        }
      });
      es.addEventListener("notify", () => emit({ type: "notify" }));
      es.addEventListener("presence", (ev) => {
        try {
          const raw = JSON.parse((ev as MessageEvent).data) as {
            projectId?: unknown;
            viewers?: unknown;
          };
          // Same shape check as the server's NOTIFY payloads (org is implied).
          const push = parsePresencePush({ ...raw, orgId: "" });
          if (push)
            emit({
              type: "presence",
              projectId: push.projectId,
              viewers: push.viewers,
            });
        } catch {
          /* ignore */
        }
      });
      es.onerror = drop;
    };

    /** Stream lost: poll meanwhile, retry, and resync once it is back. */
    const drop = () => {
      es?.close();
      es = null;
      gap = true;
      startPolling();
      // Retry the stream; 401 (signed out) keeps failing quietly to poll.
      if (!reconnectTimer) {
        reconnectTimer = setTimeout(connect, RECONNECT_MS + pollDelay);
      }
    };

    emit({ type: "status", status: "connecting" });
    connect();
    // Back online, or back to a tab while the stream is down: reconnect now
    // rather than after the backoff, so the resync comes at once.
    const reconnectNow = () => {
      if (document.visibilityState !== "visible") return;
      if (es && es.readyState === es.OPEN) return;
      // A retry started while offline may still be hanging: start afresh.
      es?.close();
      es = null;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      connect();
    };
    window.addEventListener("online", reconnectNow);
    // The browser says the network is gone. An open stream can sit there
    // without an error while pushes are lost, so drop it now: the reconnect
    // when the network is back resyncs every tab.
    window.addEventListener("offline", () => {
      if (es) drop();
    });
    document.addEventListener("visibilitychange", reconnectNow);
    window.addEventListener("pagehide", () => {
      es?.close();
      if (pollTimer) clearTimeout(pollTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
    });
  });
}

function start() {
  const st = state();
  if (st.started || typeof window === "undefined") return;
  st.started = true;

  const canShare =
    typeof BroadcastChannel !== "undefined" &&
    typeof navigator !== "undefined" &&
    "locks" in navigator &&
    !!navigator.locks;

  if (!canShare) {
    void runLeader();
    return;
  }

  st.channel = new BroadcastChannel(CHANNEL_NAME);
  st.channel.onmessage = (ev: MessageEvent<LiveMessage>) => deliver(ev.data);
  void navigator.locks.request(LOCK_NAME, () => runLeader());
}

/** Subscribe to live messages; starts the shared connection on first use. */
export function subscribeLive(listener: Listener): () => void {
  const st = state();
  st.listeners.add(listener);
  start();
  return () => {
    st.listeners.delete(listener);
  };
}

export function liveLastSeq() {
  return state().lastSeq;
}
