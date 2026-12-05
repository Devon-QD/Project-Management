/**
 * Task conversations in real time (1.20.0): the shapes shared by the server
 * (publish, LISTEN, the live stream) and the browser.
 *
 * A "talk" push says "this conversation changed, fetch it now". It is not a
 * row in live_events: it is sent with NOTIFY straight after the save commits,
 * is never coalesced or rate-capped away, and the receiving worker passes it
 * to its open streams at once (no reload, no debounce). A tab that was
 * offline or reconnecting refetches everything when its stream comes back,
 * so nothing has to be replayed.
 */

export const TALK_CHANNEL = "pm_tu_talk";

export const TALK_KINDS = [
  /** A new top-level comment on a task. */
  "comment",
  /** A reply in a comment thread. */
  "reply",
  /** A status pulse (On track / At risk / Blocked) on a task. */
  "pulse",
  /** An input request was raised, acknowledged or withdrawn. */
  "request",
  /** An input request was answered. */
  "answer",
  /** Someone's notifications or Needs my input changed (bell, Inbox). */
  "inbox",
] as const;

export type TalkKind = (typeof TALK_KINDS)[number];

/**
 * "task": everyone who can open the project gets it (any of them may have
 * the task panel open). "personal": only `userIds` get it.
 */
export type TalkScope = "task" | "personal";

export type TalkPush = {
  kind: TalkKind;
  scope: TalkScope;
  orgId: string | null;
  projectId: string | null;
  taskId: string | null;
  /** The comment, request or notification (for logs and tests only). */
  entityId: string | null;
  actorId: string | null;
  /** People it is for: their bell and Needs my input refetch. */
  userIds: string[];
};

/** What one browser receives: no other people's ids. */
export type TalkMessage = {
  kind: TalkKind;
  projectId: string | null;
  taskId: string | null;
  actorId: string | null;
  /** True when it concerns this person (bell, Needs my input, sidebar count). */
  forMe: boolean;
};

function str(v: unknown): string | null {
  return typeof v === "string" && v ? v : null;
}

function isKind(v: unknown): v is TalkKind {
  return typeof v === "string" && (TALK_KINDS as readonly string[]).includes(v);
}

export function parseTalkPush(raw: unknown): TalkPush | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!isKind(o.kind)) return null;
  if (o.scope !== "task" && o.scope !== "personal") return null;
  const userIds = Array.isArray(o.userIds)
    ? o.userIds.filter((u): u is string => typeof u === "string" && u.length > 0)
    : [];
  if (o.scope === "personal" && !userIds.length) return null;
  return {
    kind: o.kind,
    scope: o.scope,
    orgId: str(o.orgId),
    projectId: str(o.projectId),
    taskId: str(o.taskId),
    entityId: str(o.entityId),
    actorId: str(o.actorId),
    userIds,
  };
}

export function parseTalkMessage(raw: unknown): TalkMessage | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!isKind(o.kind)) return null;
  return {
    kind: o.kind,
    projectId: str(o.projectId),
    taskId: str(o.taskId),
    actorId: str(o.actorId),
    forMe: o.forMe === true,
  };
}

/** Kinds that change a task panel's Activity list. */
export function talkTouchesActivity(msg: Pick<TalkMessage, "kind">) {
  return msg.kind !== "inbox";
}
