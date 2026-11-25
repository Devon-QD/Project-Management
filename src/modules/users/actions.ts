"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";

import { DEFAULT_AUTH_POLICY } from "@/lib/auth/constants";
import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { queueEmail } from "@/lib/email/send";
import { renderInviteEmail } from "@/lib/email/templates";
import { requirePermission } from "@/lib/permissions/check";
import {
  requireSession,
  syncSessionFullName,
} from "@/modules/auth/actions";
import { renameProjectMemberDisplayNames } from "@/modules/projects/store";
import { renameUserDisplayNamesInTasks } from "@/modules/tasks/store";
import {
  bulkInvite,
  DEFAULT_LOCAL_PASSWORD,
  inviteUser,
  listRolesWithPermissions,
  listUsers,
  resetUserPasswordToDefault,
  setUserPassword,
  setUserStatus,
  unlockUserByEmail,
  updateUserFullName,
  updateUserRole,
} from "@/modules/users/store";

export async function listUsersAction() {
  const session = await requireSession();
  await requirePermission(session, "users.view");
  return listUsers();
}

export async function inviteUserAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "users.create");

  const parsed = z
    .object({
      email: z.string().email(),
      full_name: z.string().min(1).max(120),
      role_name: z.string().min(1),
    })
    .safeParse({
      email: String(formData.get("email") ?? ""),
      full_name: String(formData.get("full_name") ?? ""),
      role_name: String(formData.get("role_name") ?? "Viewer"),
    });

  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  const result = inviteUser(parsed.data);
  if ("error" in result) return { ok: false as const, error: result.error };

  const { html, subject } = await renderInviteEmail({
    inviteeName: result.full_name,
    inviterName: session.full_name,
    orgName: "PM-TU Demo",
    inviteUrl: `${process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"}/login`,
    roleName: result.role_name,
  });
  await queueEmail({
    org_id: session.org_id,
    to_email: result.email,
    to_name: result.full_name,
    subject,
    html,
    template_key: "invite",
    created_by: session.sub,
  });

  await logAudit({
    session,
    org_id: session.org_id,
    action: "invite",
    entity_type: "user",
    entity_id: result.id,
    entity_label: result.email,
    after_data: { role: result.role_name, status: result.status },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "user.invited",
    entity_type: "user",
    entity_id: result.id,
    payload: { email: result.email, role: result.role_name },
  });

  return { ok: true as const, user: result };
}

export async function bulkInviteAction(csvText: string) {
  const session = await requireSession();
  await requirePermission(session, "users.create");

  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !l.toLowerCase().startsWith("email"));

  const rows = lines.map((line) => {
    const [email = "", full_name = "", role_name = "Viewer"] = line
      .split(",")
      .map((p) => p.trim());
    return { email, full_name: full_name || email.split("@")[0] || "User", role_name };
  });

  const results = bulkInvite(rows);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "bulk_invite",
    entity_type: "user",
    entity_label: `${results.length} rows`,
    after_data: { count: results.length },
  });
  return { ok: true as const, results };
}

export async function changeRoleAction(userId: string, role_name: string) {
  const session = await requireSession();
  await requirePermission(session, "users.edit");
  const result = updateUserRole(userId, role_name);
  if ("error" in result) return { ok: false as const, error: result.error };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "role_changed",
    entity_type: "user",
    entity_id: userId,
    entity_label: result.user.email,
    after_data: { role: role_name },
  });
  return { ok: true as const };
}

export async function updateUserNameAction(userId: string, full_name: string) {
  const session = await requireSession();
  await requirePermission(session, "users.edit");
  const result = updateUserFullName(userId, full_name);
  if ("error" in result) return { ok: false as const, error: result.error };

  const name = result.user.full_name;
  renameProjectMemberDisplayNames(userId, name);
  renameUserDisplayNamesInTasks(userId, name);
  const sessionSynced = await syncSessionFullName(userId, name, session);

  await logAudit({
    session,
    org_id: session.org_id,
    action: "name_changed",
    entity_type: "user",
    entity_id: userId,
    entity_label: result.user.email,
    after_data: { full_name: name, session_synced: sessionSynced },
  });

  // Invalidate AppShell / profile badge (layout) and common surfaces that show names.
  revalidatePath("/", "layout");
  revalidatePath("/admin/users");
  revalidatePath("/directory");
  revalidatePath("/projects");

  return {
    ok: true as const,
    full_name: name,
    sessionSynced,
  };
}

export async function setUserPasswordAction(
  userId: string,
  newPassword: string,
  confirmPassword: string
) {
  const session = await requireSession();
  await requirePermission(session, "users.manage");

  const minLen = DEFAULT_AUTH_POLICY.password_min_length;
  if (newPassword.length < minLen) {
    return {
      ok: false as const,
      error: `Password must be at least ${minLen} characters.`,
    };
  }
  if (newPassword !== confirmPassword) {
    return {
      ok: false as const,
      error: "New password and confirmation do not match.",
    };
  }

  const result = setUserPassword(userId, newPassword);
  if ("error" in result) return { ok: false as const, error: result.error };

  await logAudit({
    session,
    org_id: session.org_id,
    action: "password_set",
    entity_type: "user",
    entity_id: userId,
    entity_label: result.user.email,
    after_data: { by_admin: true },
  });
  return { ok: true as const, email: result.user.email };
}

export async function resetUserPasswordAction(userId: string) {
  const session = await requireSession();
  await requirePermission(session, "users.manage");
  const result = resetUserPasswordToDefault(userId);
  if ("error" in result) return { ok: false as const, error: result.error };

  await logAudit({
    session,
    org_id: session.org_id,
    action: "password_reset",
    entity_type: "user",
    entity_id: userId,
    entity_label: result.user.email,
    after_data: { to_default: true },
  });
  return {
    ok: true as const,
    email: result.user.email,
    defaultPassword: DEFAULT_LOCAL_PASSWORD,
  };
}

export async function setStatusAction(
  userId: string,
  status: "active" | "locked" | "deactivated" | "invited"
) {
  const session = await requireSession();
  await requirePermission(session, "users.manage");
  const result = setUserStatus(userId, status);
  if ("error" in result) return { ok: false as const, error: result.error };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "status_changed",
    entity_type: "user",
    entity_id: userId,
    entity_label: result.user.email,
    after_data: { status },
  });
  return { ok: true as const };
}

export async function unlockUserAction(email: string) {
  const session = await requireSession();
  await requirePermission(session, "users.manage");
  const result = unlockUserByEmail(email);
  if ("error" in result) return { ok: false as const, error: result.error };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "status_changed",
    entity_type: "user",
    entity_id: result.user.id,
    entity_label: result.user.email,
    after_data: { status: "active", unlocked: true },
  });
  return { ok: true as const, email: result.user.email };
}

export async function listRolesAction() {
  const session = await requireSession();
  await requirePermission(session, "roles.view");
  return listRolesWithPermissions();
}
