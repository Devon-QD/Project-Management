/** Permission keys from SPEC Appendix C / §9. */

export const PERMISSION_ACTIONS = [
  "view",
  "create",
  "edit",
  "delete",
  "approve",
  "export",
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
] as const;

export type PermissionModule = (typeof PERMISSION_MODULES)[number];

export type PermissionKey = `${PermissionModule}.${PermissionAction}` | "email_settings.manage";

export function permissionKey(
  module: PermissionModule,
  action: PermissionAction
): string {
  return `${module}.${action}`;
}

/** Demo org UUID used by seed (local only). */
export const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";

export {
  ROLE_PERMISSION_MATRIX,
  permissionsForRole,
  roleHasPermission,
} from "@/lib/permissions/matrix";
