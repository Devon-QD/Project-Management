"use client";

import { useEffect, useState } from "react";

import { subscribeLive } from "@/components/live/live-connection";

/**
 * Live "needs my input" / unread counts for the sidebar Inbox badge (1.12.0).
 * One fetch per tab however many sidebars are mounted (desktop rail + phone
 * sheet). Refetches at once when the live stream says something for me was
 * saved (a mention, a request, an answer, a read notice: 1.20.0) or the
 * stream comes back after a gap; on changes to the records behind the list;
 * when the tab comes back; after an inbox action; and every two minutes
 * while visible (approvals fall due with time alone).
 */
export type InboxCounts = {
  needsInput: number;
  overdue: number;
  blockers: number;
  unread: number;
};

/** Inbox actions dispatch this so the badge follows at once. */
export const INBOX_COUNTS_EVENT = "pm-tu:inbox-counts";

const RELEVANT_TYPES = new Set([
  "input_request",
  "mention",
  "approval",
  "inbox_ack",
  "task",
  "notification",
]);
const DEBOUNCE_MS = 600;
const POLL_MS = 120_000;

type Listener = (c: InboxCounts | null) => void;

const KEY = Symbol.for("pm-tu.inbox-counts");
type State = {
  counts: InboxCounts | null;
  listeners: Set<Listener>;
  timer: ReturnType<typeof setTimeout> | null;
  inflight: boolean;
  again: boolean;
  stop: (() => void) | null;
};

function state(): State {
  const g = globalThis as typeof globalThis & { [KEY]?: State };
  if (!g[KEY]) {
    g[KEY] = {
      counts: null,
      listeners: new Set(),
      timer: null,
      inflight: false,
      again: false,
      stop: null,
    };
  }
  return g[KEY];
}

async function fetchCounts() {
  const st = state();
  if (st.inflight) {
    st.again = true;
    return;
  }
  st.inflight = true;
  try {
    const res = await fetch("/api/inbox/needs-input", { cache: "no-store" });
    if (res.ok) {
      const body = (await res.json()) as Partial<InboxCounts>;
      st.counts = {
        needsInput: Number(body.needsInput) || 0,
        overdue: Number(body.overdue) || 0,
        blockers: Number(body.blockers) || 0,
        unread: Number(body.unread) || 0,
      };
      for (const l of [...st.listeners]) l(st.counts);
    }
  } catch {
    /* offline: keep the last counts */
  } finally {
    st.inflight = false;
    if (st.again) {
      st.again = false;
      schedule(0);
    }
  }
}

function schedule(delay = DEBOUNCE_MS) {
  const st = state();
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => {
    st.timer = null;
    if (document.visibilityState === "visible") void fetchCounts();
  }, delay);
}

/** Ask every badge in this tab to refetch (after a reply / acknowledge). */
export function refreshInboxCounts() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(INBOX_COUNTS_EVENT));
}

function start() {
  const st = state();
  if (st.stop) return;
  const unsubscribe = subscribeLive((msg) => {
    if (msg.type === "talk" ? msg.talk.forMe : msg.type === "resync") schedule(0);
    else if (msg.type === "notify") schedule();
    else if (msg.type === "change" && RELEVANT_TYPES.has(msg.event.entityType)) {
      schedule(1_500);
    }
  });
  const onVisible = () => {
    if (document.visibilityState === "visible") schedule(0);
  };
  const onNudge = () => schedule(150);
  const poll = setInterval(() => {
    if (document.visibilityState === "visible") void fetchCounts();
  }, POLL_MS);
  window.addEventListener("focus", onVisible);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener(INBOX_COUNTS_EVENT, onNudge);
  st.stop = () => {
    unsubscribe();
    clearInterval(poll);
    window.removeEventListener("focus", onVisible);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener(INBOX_COUNTS_EVENT, onNudge);
    st.stop = null;
  };
  void fetchCounts();
}

export function useInboxCounts(): InboxCounts | null {
  const [counts, setCounts] = useState<InboxCounts | null>(() => state().counts);
  useEffect(() => {
    const st = state();
    st.listeners.add(setCounts);
    start();
    if (st.counts) setCounts(st.counts);
    return () => {
      st.listeners.delete(setCounts);
      if (!st.listeners.size) st.stop?.();
    };
  }, []);
  return counts;
}
