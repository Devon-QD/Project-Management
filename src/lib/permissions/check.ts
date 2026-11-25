import "server-only";

import { logAudit } from "@/lib/audit/log";
import { roleHasPermission } from "@/lib/permissions/matrix";
import type { SessionPayload } from "@/lib/auth/session";

export type PermissionCheckOpts = {
  projectId?: string | null;
  amount?: number;
  entityType?: string;
  entityId?: string | null;
  ip?: string | null;
};

export function hasPermission(
  session: SessionPayload | null | undefined,
  key: string,
  opts?: PermissionCheckOpts
): boolean {
  if (!session) return false;
  if (session.status !== "active") return false;
  return roleHasPermission(session.role_name, key, {
    amount: opts?.amount,
  });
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
