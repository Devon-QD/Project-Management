"use server";

import { revalidatePath } from "next/cache";

import { logAudit } from "@/lib/audit/log";
import { hasPermission } from "@/lib/permissions/check";
import { getUserSession, listUserSessions, revokeUserSession } from "@/lib/auth/user-sessions";
import { reloadLiveSessionLists } from "@/lib/live/session-lists";
import { requireSession } from "@/modules/auth/actions";
import { commitBeforeReply } from "@/lib/persistence/request";

export async function listSessionsAction(scope: "mine" | "org" = "mine") {
  const session = await requireSession();
  await reloadLiveSessionLists();
  const org = scope === "org" && hasPermission(session, "users.manage");
  return {
    scope: org ? ("org" as const) : ("mine" as const),
    currentSid: session.sid,
    rows: listUserSessions({ orgId: session.org_id, userId: org ? undefined : session.sub }),
  };
}

export async function revokeSessionAction(sid: string) {
  const session = await requireSession();
  const row = getUserSession(String(sid ?? ""));
  if (!row || row.org_id !== session.org_id) return { ok: false as const, error: "Session not found." };
  if (row.user_id !== session.sub && !hasPermission(session, "users.manage")) {
    return { ok: false as const, error: "You can only sign out your own sessions." };
  }
  if (row.sid === session.sid) {
    return { ok: false as const, error: "Use Sign out to end this session." };
  }
  revokeUserSession(row.sid, session.full_name, row.user_id === session.sub ? "user" : "admin");
  await logAudit({
    session,
    org_id: session.org_id,
    action: "session_revoked",
    entity_type: "session",
    entity_id: row.sid,
    entity_label: row.email,
  });
  revalidatePath("/account/sessions");
  await commitBeforeReply(session);
  return { ok: true as const };
}
