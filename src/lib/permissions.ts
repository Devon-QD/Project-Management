/** Permission keys from SPEC Appendix C / §9. */

export const PERMISSION_ACTIONS = [
  "view",
  "create",
  "edit",
  "delete",
  "approve",
  "export",
  "import",
  "manage",
] as const;

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];

export const PERMISSION_SCOPES = ["own", "project", "all"] as const;
export type PermissionScope = (typeof PERMISSION_SCOPES)[number];

export const SYSTEM_ROLES = [
  "Admin",
  "Project Manager",
  "Procurement Officer",
  "Site Staff",
  "Viewer",
] as const;

export type SystemRoleName = (typeof SYSTEM_ROLES)[number];

export const PERMISSION_MODULES = [
  "projects",
  "tasks",
  "schedule",
  "directory",
  "procurement",
  "budget",
  "documents",
  "field",
  "diary",
  "drawings",
  "qty",
  "cash_flow",
  "mobile",
  "masters",
  "what_if",
  "heatmap",
  "complete",
  "rfis",
  "submittals",
  "change_orders",
  "punch",
  "meetings",
  "reports",
  "automations",
  "users",
  "roles",
  "audit",
  "settings",
  "email_settings",
  "integrations",
  "contracts",
  "claims",
  "notices",
  "certificates",
  "disputes",
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export type PermissionKey = `${PermissionModule}.${PermissionAction}` | "email_settings.manage";

export function permissionKey(
  module: PermissionModule,
  action: PermissionAction
): string {
  return `${module}.${action}`;
}

/** Stable UUIDs for the five seeded system roles. Display names may change. */
export const ROLE_IDS: Record<SystemRoleName, string> = {
  Admin: "00000000-0000-4000-8000-000000000011",
  "Project Manager": "00000000-0000-4000-8000-000000000012",
  "Procurement Officer": "00000000-0000-4000-8000-000000000013",
  "Site Staff": "00000000-0000-4000-8000-000000000014",
  Viewer: "00000000-0000-4000-8000-000000000015",
};

/** Demo org UUID used by seed (local only). */
export const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";

export {
  ROLE_PERMISSION_MATRIX,
  permissionsForRole,
  roleHasPermission,
  hydrateLivePermissionMatrix,
  clearLivePermissionMatrix,
} from "@/lib/permissions/matrix";
export type { LiveMatrixEntry, RolePermission } from "@/lib/permissions/matrix";
export { PERMISSION_CATALOGUE, allPermissionKeys } from "@/lib/permissions/catalogue";
