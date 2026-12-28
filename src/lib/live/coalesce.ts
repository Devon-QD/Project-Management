import {
  TOPIC_COLLECTION_KEYS,
  type LiveEvent,
  type LiveTopic,
} from "@/lib/live/types";

/** Collapse LISTEN reloads so a schedule tick does not force-reload per task. */
export const LIVE_LISTEN_DEBOUNCE_MS = 250;

/** Cap client RSC refresh so a remaining burst is one refresh, not N. */
export const LIVE_CLIENT_REFRESH_DEBOUNCE_MS = 250;

/** Skip a second (topic, project) insert inside this window; persist still wrote. */
export const LIVE_PUBLISH_COALESCE_MS = 300;

/** Cluster-wide cap on live_events rows per second (LISTEN/NOTIFY included). */
export const LIVE_MAX_EVENTS_PER_SEC = 8;

/** Safety cap after (topic, project) coalescing. Overflow fans out as topic-wide. */
export const LIVE_MAX_EVENTS_PER_FLUSH = 8;

export type LiveDraft = Omit<LiveEvent, "seq">;

/**
 * One live row per (topic, project) per flush. Persist already wrote every
 * task; live is only a refresh signal. Does not drop those SQL writes.
 */
export function coalesceLiveDrafts(drafts: LiveDraft[]): LiveDraft[] {
  const seen = new Set<string>();
  const out: LiveDraft[] = [];
  for (const draft of drafts) {
    const key = `${draft.topic}:${draft.projectId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(draft);
  }
  return capLiveDrafts(out);
}

export function capLiveDrafts(drafts: LiveDraft[]): LiveDraft[] {
  if (drafts.length <= LIVE_MAX_EVENTS_PER_FLUSH) return drafts;
  const head = drafts.slice(0, LIVE_MAX_EVENTS_PER_FLUSH - 1);
  const overflowTopics = new Set(
    drafts.slice(LIVE_MAX_EVENTS_PER_FLUSH - 1).map((d) => d.topic)
  );
  for (const topic of overflowTopics) {
    if (head.length >= LIVE_MAX_EVENTS_PER_FLUSH) break;
    const representative = drafts.find((d) => d.topic === topic)!;
    head.push({ ...representative, projectId: null, entityId: null });
  }
  return head;
}

export function keysForLiveEvents(events: LiveEvent[]): Set<string> {
  const keys = new Set<string>(["projects"]);
  for (const event of events) {
    for (const key of TOPIC_COLLECTION_KEYS[event.topic]) keys.add(key);
  }
  return keys;
}

export function latestLiveEventPerTopic(events: LiveEvent[]): LiveEvent[] {
  const byTopic = new Map<LiveTopic, LiveEvent>();
  for (const event of events) {
    const prev = byTopic.get(event.topic);
    if (!prev || event.seq >= prev.seq) byTopic.set(event.topic, event);
  }
  // Oldest first: a topic keeps its first place in the map when a newer event
  // replaces it, and a browser that got the newer one first dropped the other
  // as old, so a save next to a sign-in never reached open lists (1.57.0).
  return [...byTopic.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Whether a browser has yet to act on this event; notes it as seen. `floor` is
 * where the page's data starts. Counted per topic and project, because two
 * server workers can deliver events for different things out of order: a
 * sign-in must not hide a save numbered just before it (1.57.0).
 */
export function takeLiveEvent(
  seen: Map<string, number>,
  floor: number,
  event: Pick<LiveEvent, "seq" | "topic" | "projectId">
): boolean {
  const key = `${event.topic}:${event.projectId ?? ""}`;
  if (event.seq <= Math.max(floor, seen.get(key) ?? 0)) return false;
  seen.set(key, event.seq);
  return true;
}
