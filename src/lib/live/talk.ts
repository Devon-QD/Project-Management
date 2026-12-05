/**
 * Task conversations in real time (1.20.0): the server half.
 *
 * Stores call `queueTalk` when a comment, reply, pulse, input request,
 * answer or notification is written to RAM. The next flush takes the queue
 * before it diffs, writes the rows, and right after COMMIT calls
 * `publishTalk`: this worker's open streams get the push at once and the
 * other workers get it through one NOTIFY on TALK_CHANNEL, which they pass
 * straight to their streams. The browser then refetches just that piece
 * (bell, Inbox counts, Needs my input, the open task's Activity), and the
 * routes behind those check Postgres generations first, so whichever worker
 * answers already has the row.
 *
 * Unlike live_events, pushes are never coalesced or rate-capped away: a
 * second comment inside 300 ms, or a busy second elsewhere in the org, used
 * to drop the signal until the next two-minute poll.
 */
import { fanoutTalk } from "@/lib/live/hub";
import {
  TALK_CHANNEL,
  parseTalkPush,
  type TalkPush,
} from "@/lib/live/talk-types";
import { isPersistenceActive } from "@/lib/persistence/state";

/** NOTIFY payloads must stay under 8000 bytes; leave room for the envelope. */
export const TALK_PAYLOAD_MAX = 7000;

/** One worker's pushes waiting for their rows to commit. */
const QUEUE_MAX = 5000;

const globalRef = globalThis as typeof globalThis & {
  __pmTuTalk?: { queue: TalkPush[]; origin: string };
};

function state() {
  if (!globalRef.__pmTuTalk) {
    globalRef.__pmTuTalk = {
      queue: [],
      origin: `${process.pid}-${Math.random().toString(36).slice(2, 10)}`,
    };
  }
  return globalRef.__pmTuTalk;
}

/** This worker's id on TALK_CHANNEL (its own NOTIFY echo is skipped). */
export function talkOrigin() {
  return state().origin;
}

/**
 * Announce a conversation change once its rows are saved. Without SQL
 * persistence (unit tests, memory backend) there is nothing to wait for,
 * so this worker's streams get it now.
 */
export function queueTalk(push: TalkPush) {
  if (push.scope === "personal" && !push.userIds.length) return;
  if (!isPersistenceActive()) {
    fanoutTalk(push);
    return;
  }
  const st = state();
  st.queue.push(push);
  // A flush that never comes must not grow this without bound.
  if (st.queue.length > QUEUE_MAX) st.queue.splice(0, st.queue.length - QUEUE_MAX);
}

/** Taken by a flush before it diffs RAM: these rows are in that flush. */
export function takeQueuedTalk(): TalkPush[] {
  const st = state();
  return st.queue.splice(0, st.queue.length);
}

/** Pushes still waiting (tests). */
export function queuedTalk(): readonly TalkPush[] {
  return state().queue;
}

/**
 * One push per task change and one personal push per org, however many
 * stores announced it: a mention comment writes a comment, a mention and a
 * notification, and the browser needs one nudge for each surface.
 */
export function mergeTalkPushes(pushes: TalkPush[]): TalkPush[] {
  const out: TalkPush[] = [];
  const taskSeen = new Map<string, TalkPush>();
  const personal = new Map<string, TalkPush>();
  for (const p of pushes) {
    if (p.scope === "personal") {
      const key = p.orgId ?? "";
      const prev = personal.get(key);
      if (prev) {
        for (const u of p.userIds) if (!prev.userIds.includes(u)) prev.userIds.push(u);
        continue;
      }
      const merged: TalkPush = {
        kind: "inbox",
        scope: "personal",
        orgId: p.orgId,
        projectId: null,
        taskId: null,
        entityId: null,
        actorId: p.actorId,
        userIds: [...new Set(p.userIds)],
      };
      personal.set(key, merged);
      out.push(merged);
      continue;
    }
    const key = `${p.kind}:${p.taskId ?? ""}:${p.entityId ?? ""}`;
    const prev = taskSeen.get(key);
    if (prev) {
      for (const u of p.userIds) if (!prev.userIds.includes(u)) prev.userIds.push(u);
      continue;
    }
    const copy = { ...p, userIds: [...new Set(p.userIds)] };
    taskSeen.set(key, copy);
    out.push(copy);
  }
  return out;
}

function envelope(origin: string, pushes: TalkPush[]) {
  return JSON.stringify({ o: origin, p: pushes });
}

/**
 * Split pushes into NOTIFY payloads under `max` bytes. A personal push for
 * very many people (a sweep of read notifications) is split by person.
 */
export function packTalkPayloads(
  origin: string,
  pushes: TalkPush[],
  max = TALK_PAYLOAD_MAX
): string[] {
  const parts: TalkPush[] = [];
  for (const p of pushes) {
    if (Buffer.byteLength(envelope(origin, [p])) <= max) {
      parts.push(p);
      continue;
    }
    // Too many people for one payload: halve until each piece fits.
    let pending: string[][] = [p.userIds];
    while (pending.length) {
      const ids = pending.shift()!;
      const piece = { ...p, userIds: ids };
      if (ids.length <= 1 || Buffer.byteLength(envelope(origin, [piece])) <= max) {
        parts.push(piece);
      } else {
        const mid = Math.ceil(ids.length / 2);
        pending = [ids.slice(0, mid), ids.slice(mid), ...pending];
      }
    }
  }
  const payloads: string[] = [];
  let batch: TalkPush[] = [];
  for (const p of parts) {
    const next = [...batch, p];
    if (batch.length && Buffer.byteLength(envelope(origin, next)) > max) {
      payloads.push(envelope(origin, batch));
      batch = [p];
    } else {
      batch = next;
    }
  }
  if (batch.length) payloads.push(envelope(origin, batch));
  return payloads;
}

/**
 * After COMMIT: this worker's streams now, the other workers by NOTIFY.
 * Never throws (a lost push is caught up when the tab next resyncs).
 */
export async function publishTalk(pushes: TalkPush[]) {
  if (!pushes.length) return;
  const merged = mergeTalkPushes(pushes);
  for (const p of merged) fanoutTalk(p);
  try {
    // Loaded here so the stores that queue pushes stay free of node:fs / pg.
    const { getDb } = await import("@/lib/persistence/db");
    const db = await getDb();
    if (db.kind !== "pg") return;
    for (const payload of packTalkPayloads(talkOrigin(), merged)) {
      await db.query("SELECT pg_notify($1, $2)", [TALK_CHANNEL, payload]);
    }
  } catch (err) {
    console.warn("[live] talk NOTIFY failed:", (err as Error).message);
  }
}

/** A NOTIFY payload from TALK_CHANNEL: pushes from another worker. */
export function parseTalkPayload(
  raw: unknown,
  selfOrigin: string = talkOrigin()
): TalkPush[] {
  if (!raw || typeof raw !== "object") return [];
  const o = raw as { o?: unknown; p?: unknown };
  // This worker already fanned out its own pushes before it notified.
  if (o.o === selfOrigin) return [];
  if (!Array.isArray(o.p)) return [];
  return o.p
    .map((p) => parseTalkPush(p))
    .filter((p): p is TalkPush => Boolean(p));
}

/** LISTEN handler: another worker's pushes go straight to our streams. */
export function receiveTalkPayload(raw: unknown) {
  for (const push of parseTalkPayload(raw)) fanoutTalk(push);
}
