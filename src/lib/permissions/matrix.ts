import type { SystemRoleName } from "@/lib/permissions";
import { allPermissionKeys } from "@/lib/permissions/catalogue";

export type RolePermission = {
  key: string;
  scope: "own" | "project" | "all";
  max_amount_base?: number | null;
};

export type LiveMatrixEntry = {
  keys: string[];
  permissions: RolePermission[];
};

let liveMatrix: Map<string, RolePermission[]> | null = null;

/** Hydrate the in-process matrix (server after boot/save; client via AppShell). */
export function hydrateLivePermissionMatrix(entries: LiveMatrixEntry[]) {
  const next = new Map<string, RolePermission[]>();
  for (const entry of entries) {
    for (const key of entry.keys) {
      if (!key) continue;
      next.set(key, entry.permissions);
    }
  }
  liveMatrix = next.size ? next : null;
}

export function clearLivePermissionMatrix() {
  liveMatrix = null;
}

/** Default matrix mirroring supabase/seed/001_phase1_1_seed.sql */
export const ROLE_PERMISSION_MATRIX: Record<SystemRoleName, RolePermission[]> = {
  Admin: allPermissionKeys().map((key) => ({ key, scope: "all" as const })),
  "Project Manager": [
    "projects.view",
    "projects.create",
    "projects.edit",
    "projects.export",
    "tasks.view",
    "tasks.create",
    "tasks.edit",
    "tasks.delete",
    "tasks.export",
    "tasks.manage",
    "schedule.view",
    "schedule.create",
    "schedule.edit",
    "schedule.delete",
    "schedule.import",
    "schedule.export",
    "schedule.manage",
    "directory.view",
    "directory.delete",
    "procurement.view",
    "procurement.create",
    "procurement.approve",
    "budget.view",
    "budget.edit",
    "budget.export",
    "documents.view",
    "documents.create",
    "documents.edit",
    "documents.delete",
    "documents.approve",
    "documents.manage",
    "field.view",
    "field.create",
    "field.edit",
    "field.delete",
    "field.manage",
    "rfis.view",
    "rfis.create",
    "rfis.edit",
    "rfis.delete",
    "rfis.approve",
    "rfis.manage",
    "submittals.view",
    "submittals.create",
    "submittals.edit",
    "submittals.delete",
    "submittals.approve",
    "submittals.manage",
    "change_orders.view",
    "change_orders.create",
    "change_orders.edit",
    "change_orders.approve",
    "punch.view",
    "punch.create",
    "punch.edit",
    "punch.delete",
    "punch.manage",
    "meetings.view",
    "meetings.create",
    "meetings.edit",
    "meetings.delete",
    "meetings.manage",
    "reports.view",
    "reports.export",
    "reports.manage",
    "contracts.view",
    "contracts.create",
    "contracts.edit",
    "contracts.manage",
    "claims.view",
    "claims.create",
    "claims.edit",
    "claims.manage",
    "notices.view",
    "notices.create",
    "notices.edit",
    "notices.manage",
    "contracts.export",
    "certificates.view",
    "certificates.create",
    "certificates.edit",
    "certificates.approve",
    "certificates.export",
    "disputes.view",
    "disputes.create",
    "disputes.edit",
    "disputes.manage",
    "disputes.export",
    "masters.view",
    "masters.create",
    "masters.edit",
    "masters.delete",
    "masters.manage",
    "what_if.view",
    "what_if.create",
    "what_if.edit",
    "what_if.manage",
    "heatmap.view",
    "heatmap.manage",
    "complete.view",
    "complete.manage",
    "diary.view",
    "diary.create",
    "diary.edit",
    "diary.delete",
    "diary.manage",
    "drawings.view",
    "drawings.create",
    "drawings.edit",
    "drawings.delete",
    "drawings.manage",
    "qty.view",
    "qty.edit",
    "qty.export",
    "cash_flow.view",
    "cash_flow.edit",
    "cash_flow.export",
    "mobile.view",
  ].map((key) => ({
    key,
    scope: "project" as const,
    max_amount_base:
      key === "procurement.approve" || key === "change_orders.approve"
        ? 50_000
        : null,
  })),
  "Procurement Officer": [
    "projects.view",
    "tasks.view",
    "schedule.view",
    "directory.view",
    "directory.create",
    "directory.edit",
    "directory.delete",
    "directory.manage",
    "procurement.view",
    "procurement.create",
    "procurement.edit",
    "procurement.delete",
    "procurement.approve",
    "procurement.export",
    "procurement.manage",
    "budget.view",
    "budget.edit",
    "budget.export",
    "documents.view",
    "documents.create",
    "field.view",
    "rfis.view",
    "submittals.view",
    "change_orders.view",
    "punch.view",
    "meetings.view",
    "reports.view",
    "reports.export",
    "masters.view",
    "what_if.view",
    "heatmap.view",
    "complete.view",
    "diary.view",
    "drawings.view",
    "qty.view",
    "qty.create",
    "qty.edit",
    "qty.delete",
    "qty.export",
    "qty.manage",
    "cash_flow.view",
    "cash_flow.edit",
    "cash_flow.export",
    "mobile.view",
  ].map((key) => ({ key, scope: "all" as const })),
  "Site Staff": [
    "projects.view",
    "tasks.view",
    "tasks.create",
    "tasks.edit",
    "schedule.view",
    "directory.view",
    "procurement.view",
    "documents.view",
    "documents.create",
    "field.view",
    "field.create",
    "field.edit",
    "rfis.view",
    "rfis.create",
    "submittals.view",
    "submittals.create",
    "change_orders.view",
    "punch.view",
    "punch.create",
    "punch.edit",
    "meetings.view",
    "masters.view",
    "what_if.view",
    "heatmap.view",
    "complete.view",
    "diary.view",
    "diary.create",
    "diary.edit",
    "drawings.view",
    "drawings.create",
    "drawings.edit",
    "qty.view",
    "mobile.view",
  ].map((key) => ({
    key,
    scope:
      key === "tasks.edit" || key === "field.edit"
        ? ("own" as const)
        : ("project" as const),
  })),
  Viewer: [
    "projects.view",
    "projects.export",
    "tasks.view",
    "schedule.view",
    "schedule.export",
    "directory.view",
    "procurement.view",
    "budget.view",
    "documents.view",
    "field.view",
    "rfis.view",
    "submittals.view",
    "change_orders.view",
    "punch.view",
    "meetings.view",
    "reports.view",
    "reports.export",
    "contracts.view",
    "claims.view",
    "notices.view",
    "certificates.view",
    "disputes.view",
    "masters.view",
    "what_if.view",
    "heatmap.view",
    "complete.view",
    "diary.view",
    "drawings.view",
    "qty.view",
    "cash_flow.view",
    "mobile.view",
  ].map((key) => ({ key, scope: "all" as const })),
};

export function permissionsForRole(role: string): RolePermission[] {
  const live = liveMatrix?.get(role);
  if (live) return live;
  return ROLE_PERMISSION_MATRIX[role as SystemRoleName] ?? [];
}

export function roleHasPermission(
  role: string,
  key: string,
  opts?: { amount?: number; scopeNeeded?: "own" | "project" | "all" }
): boolean {
  const perms = permissionsForRole(role);
  const match = perms.find((p) => p.key === key);
  if (!match) return false;
  if (
    opts?.amount != null &&
    match.max_amount_base != null &&
    opts.amount > match.max_amount_base
  ) {
    return false;
  }
  if (opts?.scopeNeeded != null) {
    const rank = { own: 0, project: 1, all: 2 } as const;
    if (rank[match.scope] < rank[opts.scopeNeeded]) return false;
  }
  return true;
}
