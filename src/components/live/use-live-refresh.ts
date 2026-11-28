"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

import { LIVE_CLIENT_REFRESH_DEBOUNCE_MS } from "@/lib/live/coalesce";
import {
  LIVE_TOPICS,
  parseLiveEvent,
  type LiveEvent,
  type LiveTopic,
} from "@/lib/live/types";

const FALLBACK_POLL_MS = 2500;
export const LIVE_EVENT_NAME = "pm-tu:live";

export function projectIdFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/(?:projects|masters)\/([^/]+)/);
  return m?.[1] ?? null;
}

export function topicsForPath(pathname: string): LiveTopic[] {
  if (
    pathname.startsWith("/my-work") ||
    pathname.startsWith("/inbox") ||
    pathname.startsWith("/account/sessions")
  ) {
    return ["my-work", "project"];
  }
  if (pathname.includes("/schedule") || pathname.includes("/gantt") || pathname.includes("/tasks")) {
    return ["schedule", "project"];
  }
  if (pathname.includes("/procurement")) return ["procurement", "schedule", "project"];
  if (pathname.includes("/field") || pathname.includes("/control")) {
    return ["field", "project"];
  }
  if (pathname.includes("/budget") || pathname.includes("/cost")) {
    return ["budget", "project"];
  }
  if (pathname.startsWith("/projects/") || pathname.startsWith("/masters/")) {
    return [...LIVE_TOPICS];
  }
  return ["my-work", "project"];
}

function eventMatches(
  event: LiveEvent,
  projectId: string | null,
  topics: LiveTopic[]
) {
  if (topics.length && !topics.includes(event.topic) && event.topic !== "my-work") {
    return false;
  }
  if (!projectId) return event.topic === "my-work" || event.topic === "project";
  return !event.projectId || event.projectId === projectId;
}

/**
 * First poll after mount often uses `since=0` and would replay every
 * historical live_events row as a "change", triggering router.refresh()
 * with no user save. Catch up the cursor only; apply later events.
 */
export function pollLiveEvents(lastSeq: number, body: {
  seq?: number;
  events?: unknown[];
}): { lastSeq: number; events: LiveEvent[] } {
  const parsed: LiveEvent[] = [];
  for (const raw of body.events ?? []) {
    const event = parseLiveEvent(raw);
    if (event) parsed.push(event);
  }
  const bodySeq = typeof body.seq === "number" ? body.seq : 0;
  if (lastSeq <= 0) {
    let next = lastSeq;
    for (const event of parsed) next = Math.max(next, event.seq);
    next = Math.max(next, bodySeq);
    return { lastSeq: next, events: [] };
  }
  return { lastSeq: Math.max(lastSeq, bodySeq), events: parsed };
}

export function useLiveRefresh(opts?: {
  projectId?: string | null;
  topics?: LiveTopic[];
  enabled?: boolean;
  onEvent?: (event: LiveEvent) => void;
  skipRefresh?: () => boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const projectId = opts?.projectId ?? projectIdFromPath(pathname);
  const topics = opts?.topics ?? topicsForPath(pathname);
  const enabled = opts?.enabled !== false;
  const lastSeq = useRef(0);
  const onEventRef = useRef(opts?.onEvent);
  onEventRef.current = opts?.onEvent;
  const skipRef = useRef(opts?.skipRefresh);
  skipRef.current = opts?.skipRefresh;
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const apply = useCallback(
    (event: LiveEvent) => {
      if (event.seq <= lastSeq.current) return;
      lastSeq.current = event.seq;
      if (!eventMatches(event, projectId, topics)) return;
      window.dispatchEvent(new CustomEvent(LIVE_EVENT_NAME, { detail: event }));
      onEventRef.current?.(event);
      if (skipRef.current?.()) return;
      if (document.documentElement.dataset.liveHold === "1") return;
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        if (skipRef.current?.()) return;
        if (document.documentElement.dataset.liveHold === "1") return;
        router.refresh();
      }, LIVE_CLIENT_REFRESH_DEBOUNCE_MS);
    },
    [projectId, router, topics]
  );

  useEffect(() => {
    if (!enabled) return;
    let es: EventSource | null = null;
    let fallback: ReturnType<typeof setInterval> | null = null;
    let stopped = false;

    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      const params = new URLSearchParams({
        since: String(lastSeq.current),
      });
      if (projectId) params.set("projectId", projectId);
      if (topics.length) params.set("topics", topics.join(","));
      const res = await fetch(`/api/live/poll?${params}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as { seq?: number; events?: unknown[] };
      const caught = pollLiveEvents(lastSeq.current, body);
      lastSeq.current = Math.max(lastSeq.current, caught.lastSeq);
      for (const event of caught.events) apply(event);
    };

    const startFallback = () => {
      if (fallback) return;
      fallback = setInterval(() => {
        void poll();
      }, FALLBACK_POLL_MS);
    };

    const stopFallback = () => {
      if (fallback) {
        clearInterval(fallback);
        fallback = null;
      }
    };

    document.documentElement.dataset.liveStatus = "poll";
    startFallback();
    try {
      const params = new URLSearchParams();
      if (projectId) params.set("projectId", projectId);
      es = new EventSource(`/api/live/stream?${params}`);
      es.addEventListener("hello", (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data) as { seq?: number };
          if (typeof data.seq === "number") lastSeq.current = Math.max(lastSeq.current, data.seq);
        } catch {
          /* ignore */
        }
        document.documentElement.dataset.liveStatus = "sse";
        stopFallback();
      });
      es.addEventListener("change", (ev) => {
        try {
          const event = parseLiveEvent(JSON.parse((ev as MessageEvent).data));
          if (event) apply(event);
        } catch {
          /* ignore */
        }
      });
      es.onopen = () => {
        document.documentElement.dataset.liveStatus = "sse";
        stopFallback();
      };
      es.onerror = () => {
        es?.close();
        es = null;
        if (!stopped) {
          document.documentElement.dataset.liveStatus = "poll";
          startFallback();
        }
      };
    } catch {
      document.documentElement.dataset.liveStatus = "poll";
      startFallback();
    }

    const onVis = () => {
      if (document.visibilityState === "visible") void poll();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      es?.close();
      stopFallback();
      if (refreshTimer.current) {
        clearTimeout(refreshTimer.current);
        refreshTimer.current = null;
      }
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [apply, enabled, projectId, topics]);
}
