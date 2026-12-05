"use server";

import { z } from "zod";

import {
  flushPersistence,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { requireSession } from "@/modules/auth/actions";
import { NEEDS_INPUT_KINDS } from "@/modules/inbox/needs-input";
import {
  NEEDS_INPUT_COLLECTIONS,
  loadNeedsInput,
} from "@/modules/inbox/needs-input-server";
import {
  INBOX_ACTION_COLLECTIONS,
  acknowledgeItem,
  quickReply,
} from "@/modules/inbox/service";

/** Inbox → Needs my input for the signed-in person. */
export async function getNeedsInputAction() {
  const session = await requireSession();
  // Refetched on a live push (1.20.0): always check Postgres generations.
  await reloadSqlCollections(new Set(NEEDS_INPUT_COLLECTIONS), { force: true });
  return loadNeedsInput(session);
}

const itemSchema = z.object({
  kind: z.enum(NEEDS_INPUT_KINDS),
  id: z.string().min(1).max(64),
});

async function reloadForAction() {
  await reloadSqlCollections(new Set(INBOX_ACTION_COLLECTIONS), {
    force: true,
  });
}

/** Answer a request, reply to a mention, or comment on a ball-in-court task. */
export async function quickReplyAction(input: {
  kind: string;
  id: string;
  body: string;
}) {
  const session = await requireSession();
  const parsed = itemSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: "invalid" as const, message: "Unknown item." };
  }
  await reloadForAction();
  const res = await quickReply(session, {
    ...parsed.data,
    body: String(input.body ?? ""),
  });
  if (res.ok) await flushPersistence(null);
  return res;
}

/** Mark the item seen or handled without replying. */
export async function acknowledgeItemAction(input: { kind: string; id: string }) {
  const session = await requireSession();
  const parsed = itemSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: "invalid" as const, message: "Unknown item." };
  }
  await reloadForAction();
  const res = await acknowledgeItem(session, parsed.data);
  if (res.ok) await flushPersistence(null);
  return res;
}
