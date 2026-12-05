import "server-only";

import { logAudit } from "@/lib/audit/log";
import {
  permissionAllowedOnProject,
  projectAcl,
} from "@/lib/permissions/project-acl";
import { roleHasPermission } from "@/lib/permissions/matrix";
import type { PermissionScopeNeeded } from "@/lib/permissions/scope";
import type { SessionPayload } from "@/lib/auth/session";
import {
  sessionRoleIds,
  sessionRoleNames,
} from "@/lib/permissions/session-roles";

export type PermissionCheckOpts = {
  projectId?: string | null;
  amount?: number;
  scopeNeeded?: PermissionScopeNeeded;
  entityType?: string;
  entityId?: string | null;
  ip?: string | null;
};

function orgPermissionKeys(session: SessionPayload): string[] {
  const names = sessionRoleNames(session);
  const ids = sessionRoleIds(session);
  const keys = [...names];
  for (const id of ids) {
    if (!names.includes(id)) keys.push(id);
  }
  return keys;
}

function anyRoleHolds(
  keys: string[],
  permission: string,
  optsCheck?: { amount?: number; scopeNeeded?: PermissionScopeNeeded }
): boolean {
  return keys.some((role) => roleHasPermission(role, permission, optsCheck));
}

export function hasPermission(
  session: SessionPayload | null | undefined,
  key: string,
  opts?: PermissionCheckOpts
): boolean {
  if (!session) return false;
  if (session.status !== "active") return false;
  const optsCheck = {
    amount: opts?.amount,
    scopeNeeded: opts?.scopeNeeded,
  };
  const roleKeys = orgPermissionKeys(session);
  const orgHoldsKey = anyRoleHolds(roleKeys, key);
  const orgOk = anyRoleHolds(roleKeys, key, optsCheck);
  if (opts?.projectId) {
    return permissionAllowedOnProject({
      key,
      orgOk,
      orgHoldsKey,
      acl: projectAcl(session, opts.projectId),
    });
  }
  return orgOk;
}

export async function requirePermission(
  session: SessionPayload,
  key: string,
  opts?: PermissionCheckOpts
): Promise<void> {
  if (hasPermission(session, key, opts)) return;

  await logAudit({
    session,
    org_id: session.org_id,
    action: "permission_denied",
    entity_type: opts?.entityType ?? "permission",
    entity_id: opts?.entityId ?? null,
    entity_label: key,
    project_id: opts?.projectId ?? null,
    after_data: { permission: key, amount: opts?.amount ?? null },
    ip: opts?.ip ?? null,
  });

  throw new PermissionDeniedError(key);
}

export class PermissionDeniedError extends Error {
  readonly code = "PERMISSION_DENIED" as const;
  constructor(public readonly permission: string) {
    super(`Permission denied: ${permission}`);
    this.name = "PermissionDeniedError";
  }
}
