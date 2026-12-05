import { queueTalk } from "@/lib/live/talk";
import { persistentArray, touch } from "@/lib/persistence/state";

/**
 * "Acknowledge" on a Needs-my-input item that has no state of its own to
 * change (1.12.0): an approval waiting on your role, a task whose ball is
 * in your court, or (1.19.1) your task's deadline coming up or passed. One row per person and item. `stamp` records what the item
 * looked like when acknowledged; when it changes (the task is edited, the
 * approval escalates or falls overdue) the item comes back.
 *
 * Mentions and input requests keep their own state (mentions.read_at,
 * input_requests.status) and never use this table.
 */
export type InboxAckItemType = "approval" | "task" | "task_deadline";

export type InboxAck = {
  id: string;
  org_id: string;
  user_id: string;
  item_type: InboxAckItemType;
  item_id: string;
  stamp: string;
  acknowledged_at: string;
};

function acks() {
  return persistentArray<InboxAck>("inbox_acks", () => []);
}

/** Their other tabs and devices drop the item too (1.20.0). */
function announce(ack: InboxAck) {
  queueTalk({
    kind: "inbox",
    scope: "personal",
    orgId: ack.org_id,
    projectId: null,
    taskId: null,
    entityId: null,
    actorId: ack.user_id,
    userIds: [ack.user_id],
  });
}

export function ackKey(itemType: string, itemId: string) {
  return `${itemType}:${itemId}`;
}

/** This person's acknowledgements, keyed "type:id" → stamp. */
export function ackStampsFor(userId: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const a of acks()) {
    if (a.user_id === userId) out.set(ackKey(a.item_type, a.item_id), a.stamp);
  }
  return out;
}

/** Record (or refresh) an acknowledgement. Returns the row and whether it changed. */
export function upsertInboxAck(input: {
  org_id: string;
  user_id: string;
  item_type: InboxAckItemType;
  item_id: string;
  stamp: string;
  at?: string;
}): { ack: InboxAck; changed: boolean } {
  const at = input.at ?? new Date().toISOString();
  const rows = acks();
  const existing = rows.find(
    (a) =>
      a.user_id === input.user_id &&
      a.item_type === input.item_type &&
      a.item_id === input.item_id
  );
  if (existing) {
    if (existing.stamp === input.stamp) return { ack: existing, changed: false };
    existing.stamp = input.stamp;
    existing.acknowledged_at = at;
    touch("inbox_acks");
    announce(existing);
    return { ack: existing, changed: true };
  }
  const ack: InboxAck = {
    id: crypto.randomUUID(),
    org_id: input.org_id,
    user_id: input.user_id,
    item_type: input.item_type,
    item_id: input.item_id,
    stamp: input.stamp,
    acknowledged_at: at,
  };
  rows.push(ack);
  touch("inbox_acks");
  announce(ack);
  return { ack, changed: true };
}
