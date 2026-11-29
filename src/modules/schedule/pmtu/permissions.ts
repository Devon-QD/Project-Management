import {
  hasPermission,
  requirePermission,
  type PermissionCheckOpts,
} from "@/lib/permissions/check";
import { allPermissionKeys } from "@/lib/permissions/catalogue";
import type { SessionPayload } from "@/lib/auth/session";

let cachedKeys: Set<string> | null = null;

function catalogueKeys(): Set<string> {
  if (!cachedKeys) cachedKeys = new Set(allPermissionKeys());
  return cachedKeys;
}

/**
 * Prefer `schedule.export` when the catalogue has it (PERMISSIONS agent);
 * otherwise fall back to `schedule.view`.
 */
export async function requireScheduleExport(
  session: SessionPayload,
  opts?: PermissionCheckOpts
) {
  if (catalogueKeys().has("schedule.export")) {
    await requirePermission(session, "schedule.export", opts);
    return;
  }
  await requirePermission(session, "schedule.view", opts);
}

/**
 * Prefer `schedule.import` when present; otherwise `schedule.manage`.
 */
export async function requireScheduleImport(
  session: SessionPayload,
  opts?: PermissionCheckOpts
) {
  if (catalogueKeys().has("schedule.import")) {
    await requirePermission(session, "schedule.import", opts);
    return;
  }
  await requirePermission(session, "schedule.manage", opts);
}

export function canScheduleExport(
  session: SessionPayload | null | undefined,
  opts?: PermissionCheckOpts
): boolean {
  if (!session) return false;
  if (catalogueKeys().has("schedule.export")) {
    return hasPermission(session, "schedule.export", opts);
  }
  return hasPermission(session, "schedule.view", opts);
}

export function canScheduleImport(
  session: SessionPayload | null | undefined,
  opts?: PermissionCheckOpts
): boolean {
  if (!session) return false;
  if (catalogueKeys().has("schedule.import")) {
    return hasPermission(session, "schedule.import", opts);
  }
  return hasPermission(session, "schedule.manage", opts);
}
