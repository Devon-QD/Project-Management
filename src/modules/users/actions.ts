"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";

import {
  flushPersistence,
  persistenceDb,
  preparePgRequest,
  reloadSqlCollections,
} from "@/lib/persistence/sync";

import { DEFAULT_AUTH_POLICY } from "@/lib/auth/constants";
import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { queueEmail } from "@/lib/email/send";
import {
  renderInviteEmail,
  renderPasswordResetEmail,
} from "@/lib/email/templates";
import {
  ACCOUNT_LINK_TTL_HOURS,
  issueAccountLink,
} from "@/lib/auth/account-links";
import { isLocalAuthRuntime } from "@/lib/auth/constants";
import type { SessionPayload } from "@/lib/auth/session";
import {
  listLocalUsers,
  saveLocalUser,
  type LocalUser,
} from "@/lib/auth/local-users";
import { APP_NAME } from "@/lib/constants";
import { publicAppUrl } from "@/lib/install/config";
import { orgDisplayName } from "@/lib/org/settings-store";
import { requirePermission } from "@/lib/permissions/check";
import type { RolePermission } from "@/lib/permissions/matrix";
import {
  requireSession,
  syncSessionFullName,
} from "@/modules/auth/actions";
import { renameProjectMemberDisplayNames } from "@/modules/projects/store";
import { renameUserDisplayNamesInTasks } from "@/modules/tasks/store";
import { renameUserInInputRequests } from "@/modules/input-requests/store";
import {
  bulkInvite,
  createUser,
  deleteUser,
  inviteUser,
  listRolesWithPermissions,
  listUsers,
  resetUserPasswordToTemporary,
  setUserPassword,
  setUserStatus,
  unlockUserByEmail,
  updateUserFullName,
  updateUserRoles,
  userHasBlockingFkRefs,
} from "@/modules/users/store";
import {
  resetLiveRole,
  updateLiveRole,
} from "@/modules/users/roles-store";
import { commitBeforeReply } from "@/lib/persistence/request";

function publicUser(user: LocalUser) {
  const { password_hash: _hash, mfa_secret: _secret, ...rest } = user;
  return rest;
}

/** "Also send invite email" on create-with-password: points at /login. */
async function queueInviteEmail(session: SessionPayload, user: LocalUser) {
  const { html, text, subject } = await renderInviteEmail({
    inviteeName: user.full_name,
    inviterName: session.full_name,
    orgName: orgDisplayName(session.org_id, APP_NAME),
    inviteUrl: `${publicAppUrl()}/login`,
    roleName: user.role_name,
  });
  await queueEmail({
    org_id: session.org_id,
    to_email: user.email,
    to_name: user.full_name,
    subject,
    html,
    text,
    template_key: "invite",
    created_by: session.sub,
  });
}

/**
 * Issue a single-use invite or reset link for `user` and email it straight
 * away. Returns the link so an Admin can also pass it on by hand (installs
 * without email set up). Never written to the audit log.
 */
async function sendAccountLink(
  session: Pick<SessionPayload, "sub" | "org_id" | "full_name">,
  user: LocalUser,
  purpose: "invite" | "reset"
) {
  const { url, link } = issueAccountLink({
    user,
    purpose,
    createdBy: session.sub,
  });
  const rendered =
    purpose === "invite"
      ? await renderInviteEmail({
          inviteeName: user.full_name,
          inviterName: session.full_name,
          orgName: orgDisplayName(session.org_id, APP_NAME),
          inviteUrl: url,
          roleName: user.role_name,
          expiresInHours: ACCOUNT_LINK_TTL_HOURS,
        })
      : await renderPasswordResetEmail({
          name: user.full_name,
          resetUrl: url,
          expiresInHours: ACCOUNT_LINK_TTL_HOURS,
        });
  // Persist the link before the email goes out: another worker may serve
  // the click.
  await flushPersistence(null);
  const message = await queueEmail(
    {
      org_id: user.org_id,
      to_email: user.email,
      to_name: user.full_name,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      template_key: purpose === "invite" ? "invite_link" : "password_reset_link",
      meta: { redact_after_send: true, link_id: link.id },
      created_by: session.sub,
    },
    { sendNow: true }
  );
  return {
    url,
    expiresAt: link.expires_at,
    emailStatus: linkEmailStatus(message),
  };
}

/** What happened to a link email, in terms an Admin can act on. */
function linkEmailStatus(message: {
  status: string;
  provider: string | null;
}): "sent" | "queued" | "not_set_up" | "failed" {
  if (message.provider === "stub") return "not_set_up";
  if (message.status === "sent") return "sent";
  if (message.status === "failed") return "failed";
  return "queued";
}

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

  const sent = await sendAccountLink(session, result, "invite");

  await logAudit({
    session,
    org_id: session.org_id,
    action: "invite",
    entity_type: "user",
    entity_id: result.id,
    entity_label: result.email,
    after_data: {
      role: result.role_name,
      status: result.status,
      invite_link_expires_at: sent.expiresAt,
      email_status: sent.emailStatus,
    },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "user.invited",
    entity_type: "user",
    entity_id: result.id,
    payload: { email: result.email, role: result.role_name },
  });

  revalidatePath("/admin/users");
  return {
    ok: true as const,
    user: publicUser(result),
    inviteUrl: sent.url,
    expiresAt: sent.expiresAt,
    emailStatus: sent.emailStatus,
  };
}

export async function createUserAction(input: {
  email: string;
  full_name: string;
  role_name: string;
  role_names?: string[];
  password: string;
  confirmPassword: string;
  sendInvite?: boolean;
}) {
  const session = await requireSession();
  await requirePermission(session, "users.create");

  const parsed = z
    .object({
      email: z.string().email(),
      full_name: z.string().min(1).max(120),
      role_name: z.string().min(1),
      role_names: z.array(z.string().min(1)).optional(),
      password: z.string().min(1),
      confirmPassword: z.string().min(1),
      sendInvite: z.boolean().optional(),
    })
    .safeParse(input);

  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  const minLen = DEFAULT_AUTH_POLICY.password_min_length;
  if (parsed.data.password.length < minLen) {
    return {
      ok: false as const,
      error: `Password must be at least ${minLen} characters.`,
    };
  }
  if (parsed.data.password !== parsed.data.confirmPassword) {
    return {
      ok: false as const,
      error: "New password and confirmation do not match.",
    };
  }

  const result = createUser({
    email: parsed.data.email,
    full_name: parsed.data.full_name,
    role_name: parsed.data.role_name,
    role_names: parsed.data.role_names,
    password: parsed.data.password,
  });
  if ("error" in result) return { ok: false as const, error: result.error };
  await flushPersistence(null);

  if (parsed.data.sendInvite) {
    await queueInviteEmail(session, result);
  }

  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "user",
    entity_id: result.id,
    entity_label: result.email,
    after_data: {
      role: result.role_name,
      roles: result.role_names,
      status: result.status,
      with_password: true,
      invite_email: Boolean(parsed.data.sendInvite),
    },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "user.created",
    entity_type: "user",
    entity_id: result.id,
    payload: {
      email: result.email,
      role: result.role_name,
      roles: result.role_names,
      invite_email: Boolean(parsed.data.sendInvite),
    },
  });

  revalidatePath("/admin/users");
  revalidatePath("/directory");

  return {
    ok: true as const,
    user: publicUser(result),
    inviteQueued: Boolean(parsed.data.sendInvite),
  };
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

  const created = bulkInvite(rows);
  const results = [];
  for (const row of created) {
    if ("error" in row.result) {
      results.push({ input: row.input, result: row.result });
      continue;
    }
    const sent = await sendAccountLink(session, row.result, "invite");
    results.push({
      input: row.input,
      result: publicUser(row.result),
      inviteUrl: sent.url,
      emailStatus: sent.emailStatus,
    });
  }
  await logAudit({
    session,
    org_id: session.org_id,
    action: "bulk_invite",
    entity_type: "user",
    entity_label: `${results.length} rows`,
    after_data: {
      count: results.length,
      invited: results.filter((r) => "inviteUrl" in r).length,
    },
  });
  revalidatePath("/admin/users");
  return { ok: true as const, results };
}

export async function changeRoleAction(userId: string, role_name: string) {
  return changeRolesAction(userId, [role_name]);
}

export async function changeRolesAction(userId: string, role_names: string[]) {
  const session = await requireSession();
  await requirePermission(session, "users.edit");

  const parsed = z
    .array(z.string().trim().min(1))
    .min(1, "Select at least one role")
    .safeParse(role_names);
  if (!parsed.success) {
    return {
      ok: false as const,
      error: parsed.error.issues[0]?.message ?? "Invalid roles",
    };
  }

  const before = listUsers().find((u) => u.id === userId);
  const result = updateUserRoles(userId, parsed.data);
  if ("error" in result) return { ok: false as const, error: result.error };
  await flushPersistence(null);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "role_changed",
    entity_type: "user",
    entity_id: userId,
    entity_label: result.user.email,
    before_data: before
      ? { role: before.role_name, roles: before.role_names }
      : null,
    after_data: {
      role: result.user.role_name,
      roles: result.user.role_names,
    },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "security.role_changed",
    entity_type: "user",
    entity_id: userId,
    payload: {
      email: result.user.email,
      role: result.user.role_name,
      roles: result.user.role_names,
    },
  });
  revalidatePath("/admin/users");
  revalidatePath("/", "layout");
  return {
    ok: true as const,
    role_name: result.user.role_name,
    role_names: result.user.role_names,
  };
}

export async function updateUserNameAction(userId: string, full_name: string) {
  const session = await requireSession();
  await requirePermission(session, "users.edit");
  const result = updateUserFullName(userId, full_name);
  if ("error" in result) return { ok: false as const, error: result.error };

  const name = result.user.full_name;
  renameProjectMemberDisplayNames(userId, name);
  renameUserDisplayNamesInTasks(userId, name);
  renameUserInInputRequests(userId, name);
  // Same as role edits: write SQL SoT + NOTIFY before soft-nav / other workers
  // rehydrate resident `users` from a stale snapshot.
  await flushPersistence(null);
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
  revalidatePath("/my-work");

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
  await commitBeforeReply(session);
  return { ok: true as const, email: result.user.email };
}

export async function resetUserPasswordAction(userId: string) {
  const session = await requireSession();
  await requirePermission(session, "users.manage");
  const result = resetUserPasswordToTemporary(userId);
  if ("error" in result) return { ok: false as const, error: result.error };

  await logAudit({
    session,
    org_id: session.org_id,
    action: "password_reset",
    entity_type: "user",
    entity_id: userId,
    entity_label: result.user.email,
    after_data: { temporary: true, must_change: true },
  });
  await commitBeforeReply(session);
  return {
    ok: true as const,
    email: result.user.email,
    temporaryPassword: result.temporaryPassword,
  };
}

/**
 * Email the person a single-use link to choose a new password (72 hours).
 * Their current password keeps working until they use it.
 */
export async function sendResetLinkAction(userId: string) {
  const session = await requireSession();
  await requirePermission(session, "users.manage");
  if (!isLocalAuthRuntime()) {
    return {
      ok: false as const,
      error: "Password links need local auth (AUTH_MODE=local).",
    };
  }
  await reloadSqlCollections(new Set(["users", "account_link_tokens"]), {
    force: true,
  });
  const parsed = z.string().min(1).safeParse(userId);
  if (!parsed.success) return { ok: false as const, error: "Invalid user" };
  const user = listLocalUsers().find(
    (u) => u.id === parsed.data && u.org_id === session.org_id
  );
  if (!user) return { ok: false as const, error: "Not found" };
  if (user.status === "deactivated") {
    return {
      ok: false as const,
      error: "This account is deactivated. Unlock it first.",
    };
  }

  const sent = await sendAccountLink(session, user, "reset");
  await logAudit({
    session,
    org_id: session.org_id,
    action: "password_reset_link",
    entity_type: "user",
    entity_id: user.id,
    entity_label: user.email,
    after_data: {
      link_expires_at: sent.expiresAt,
      email_status: sent.emailStatus,
    },
  });
  return {
    ok: true as const,
    email: user.email,
    resetUrl: sent.url,
    expiresAt: sent.expiresAt,
    emailStatus: sent.emailStatus,
  };
}

function qIdent(name: string) {
  return `"${name.replace(/"/g, '""')}"`;
}

async function postgresBlockingUserFks(userId: string): Promise<boolean> {
  const db = persistenceDb();
  if (!db) return false;
  try {
    const { rows } = await db.query<{
      table_name: string;
      column_name: string;
      on_delete: string;
    }>(
      `SELECT
         c.relname AS table_name,
         a.attname AS column_name,
         CASE con.confdeltype
           WHEN 'c' THEN 'cascade'
           WHEN 'n' THEN 'set null'
           ELSE 'block'
         END AS on_delete
       FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid
       JOIN pg_class ref ON ref.oid = con.confrelid
       JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY (con.conkey)
       WHERE con.contype = 'f' AND ref.relname = 'users'`
    );
    for (const row of rows) {
      if (row.on_delete !== "block") continue;
      const hit = await db.query(
        `SELECT 1 AS one FROM ${qIdent(row.table_name)} WHERE ${qIdent(row.column_name)} = $1 LIMIT 1`,
        [userId]
      );
      if (hit.rows.length) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function userStillInSql(userId: string): Promise<boolean> {
  const db = persistenceDb();
  if (!db) return false;
  try {
    const { rows } = await db.query<{ id: string }>(
      `SELECT id FROM users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function deleteUserAction(userId: string) {
  const session = await requireSession();
  await requirePermission(session, "users.delete");
  await preparePgRequest(null, { forceReload: true });

  const parsed = z.string().min(1).safeParse(userId);
  if (!parsed.success) return { ok: false as const, error: "Invalid user" };

  const blocking =
    userHasBlockingFkRefs(parsed.data) ||
    (await postgresBlockingUserFks(parsed.data));
  let result = deleteUser(parsed.data, session.sub, {
    blockingRefs: blocking,
    actorName: session.full_name,
  });
  if ("error" in result) return { ok: false as const, error: result.error };

  await flushPersistence(null);

  if (result.mode === "deleted" && (await userStillInSql(parsed.data))) {
    saveLocalUser({ ...result.user, status: "deactivated" });
    result = deleteUser(parsed.data, session.sub, {
      blockingRefs: true,
      actorName: session.full_name,
    });
    if ("error" in result) return { ok: false as const, error: result.error };
    await flushPersistence(null);
  }

  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "user",
    entity_id: parsed.data,
    entity_label: result.user.email,
    after_data:
      result.mode === "deleted"
        ? { removed: true }
        : { fallback: "deactivated", status: "deactivated" },
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key:
      result.mode === "deleted" ? "user.deleted" : "user.deactivated",
    entity_type: "user",
    entity_id: parsed.data,
    payload: { email: result.user.email, mode: result.mode },
  });

  revalidatePath("/admin/users");
  revalidatePath("/directory");

  return {
    ok: true as const,
    mode: result.mode,
    email: result.user.email,
    user: publicUser(result.user),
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
  await commitBeforeReply(session);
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
  await commitBeforeReply(session);
  return { ok: true as const, email: result.user.email };
}

export async function listRolesAction() {
  const session = await requireSession();
  await requirePermission(session, "roles.view");
  return listRolesWithPermissions();
}

const permissionSchema = z.object({
  key: z.string().min(1),
  scope: z.enum(["own", "project", "all"]),
  max_amount_base: z.number().nullable().optional(),
});

export async function updateRoleAction(input: {
  id: string;
  name: string;
  permissions: RolePermission[];
}) {
  const session = await requireSession();
  await requirePermission(session, "roles.edit");
  await preparePgRequest(null, { forceReload: true });

  const parsed = z
    .object({
      id: z.string().min(1),
      name: z.string().min(1).max(80),
      permissions: z.array(permissionSchema),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "Invalid role" };

  const result = updateLiveRole(parsed.data.id, {
    name: parsed.data.name,
    permissions: parsed.data.permissions,
  });
  if ("error" in result) return { ok: false as const, error: result.error };

  await flushPersistence(null);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "role",
    entity_id: result.id,
    entity_label: result.name,
    after_data: {
      name: result.name,
      permission_count: result.permissions.length,
      users: result.user_count,
    },
  });
  revalidatePath("/", "layout");
  revalidatePath("/admin/roles");
  revalidatePath("/admin/users");
  revalidatePath("/settings");
  return { ok: true as const, role: result };
}

export async function resetRoleAction(roleId: string) {
  const session = await requireSession();
  await requirePermission(session, "roles.manage");
  await preparePgRequest(null, { forceReload: true });

  const parsed = z.string().min(1).safeParse(roleId);
  if (!parsed.success) return { ok: false as const, error: "Invalid role" };

  const result = resetLiveRole(parsed.data);
  if ("error" in result) return { ok: false as const, error: result.error };

  await flushPersistence(null);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "role",
    entity_id: result.id,
    entity_label: result.name,
    after_data: { reset: true, permission_count: result.permissions.length },
  });
  revalidatePath("/", "layout");
  revalidatePath("/admin/roles");
  revalidatePath("/admin/users");
  return { ok: true as const, role: result };
}
