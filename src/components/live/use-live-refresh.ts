"use client";

import { useCallback, useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";

import { liveLastSeq, subscribeLive } from "@/components/live/live-connection";
import { installOfflineRefreshGuard } from "@/components/live/offline-refresh-guard";
import { LIVE_CLIENT_REFRESH_DEBOUNCE_MS, takeLiveEvent } from "@/lib/live/coalesce";
import { liveEventConcernsPath } from "@/lib/live/relevance";
import {
  LIVE_TOPICS,
  PANE_ONLY_TOPICS,
  parseLiveEvent,
  type LiveEvent,
  type LiveTopic,
} from "@/lib/live/types";

export const LIVE_EVENT_NAME = "pm-tu:live";

/**
 * `document.documentElement.dataset` key set while a task list that fetches
 * its own changed tasks is on the page (useLiveTaskList, 1.47.0): saves to
 * tasks then skip the page refresh, which re-sent the whole project.
 */
export const LIVE_TASK_ROWS_FLAG = "liveTaskRows";
/** Bell nudge relayed from the shared live stream. */
export const LIVE_NOTIFY_EVENT_NAME = "pm-tu:live-notify";

export function projectIdFromPath(pathname: string): string | null {
  const m = pathname.match(/^\/(?:projects|masters)\/([^/]+)/);
  return m?.[1] ?? null;
}

export function topicsForPath(pathname: string): LiveTopic[] {
  if (
    pathname === "/" ||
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
    // Pane-only topics (meeting notes) never refresh the page under the pane.
    return LIVE_TOPICS.filter((t) => !PANE_ONLY_TOPICS.includes(t));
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
  const topicsKey = topics.join(",");
  const enabled = opts?.enabled !== false;
  /** Events up to here were already in the page when the stream opened. */
  const lastSeq = useRef(0);
  const seen = useRef(new Map<string, number>());
  const onEventRef = useRef(opts?.onEvent);
  onEventRef.current = opts?.onEvent;
  const skipRef = useRef(opts?.skipRefresh);
  skipRef.current = opts?.skipRefresh;
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** A matching change arrived while this tab was hidden. */
  const staleWhileHidden = useRef(false);

  const scheduleRefresh = useCallback(() => {
    if (document.visibilityState !== "visible") {
      // Hidden tabs do not re-render on every save; one refresh on return.
      staleWhileHidden.current = true;
      return;
    }
    if (skipRef.current?.()) return;
    if (document.documentElement.dataset.liveHold === "1") return;
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => {
      refreshTimer.current = null;
      if (skipRef.current?.()) return;
      if (document.documentElement.dataset.liveHold === "1") return;
      // Offline, the refresh fails and Next.js falls back to loading the
      // whole page, which leaves the browser's offline page in place of the
      // app. The stream's resync refreshes once the network is back (1.20.0);
      // installOfflineRefreshGuard covers one already queued (1.22.1).
      if (navigator.onLine === false) return;
      router.refresh();
    }, LIVE_CLIENT_REFRESH_DEBOUNCE_MS);
  }, [router]);

  const apply = useCallback(
    (event: LiveEvent) => {
      if (!takeLiveEvent(seen.current, lastSeq.current, event)) return;
      if (!eventMatches(event, projectId, topicsKey ? (topicsKey.split(",") as LiveTopic[]) : [])) {
        return;
      }
      // Someone signing in elsewhere changes nothing on this page (1.30.1).
      if (!liveEventConcernsPath(event, pathname)) return;
      window.dispatchEvent(new CustomEvent(LIVE_EVENT_NAME, { detail: event }));
      onEventRef.current?.(event);
      // The task list on this page fetches the changed tasks itself (1.47.0).
      if (event.entityType === "task" && document.documentElement.dataset[LIVE_TASK_ROWS_FLAG] === "1") {
        return;
      }
      scheduleRefresh();
    },
    [projectId, topicsKey, scheduleRefresh, pathname]
  );

  // A refresh queued while online can still run after the network drops.
  useEffect(() => installOfflineRefreshGuard(), []);

  useEffect(() => {
    if (!enabled) return;
    lastSeq.current = Math.max(lastSeq.current, liveLastSeq());
    const unsubscribe = subscribeLive((msg) => {
      if (msg.type === "change") apply(msg.event);
      else if (msg.type === "hello") lastSeq.current = Math.max(lastSeq.current, msg.seq);
      // The stream is back after a gap: changes saved meanwhile were not
      // pushed, so bring the page up to date (1.20.0).
      else if (msg.type === "resync") scheduleRefresh();
      else if (msg.type === "notify") {
        window.dispatchEvent(new CustomEvent(LIVE_NOTIFY_EVENT_NAME));
      }
    });
    const onVis = () => {
      if (document.visibilityState === "visible" && staleWhileHidden.current) {
        staleWhileHidden.current = false;
        scheduleRefresh();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      unsubscribe();
      if (refreshTimer.current) {
        clearTimeout(refreshTimer.current);
        refreshTimer.current = null;
      }
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [apply, enabled, scheduleRefresh]);
}
