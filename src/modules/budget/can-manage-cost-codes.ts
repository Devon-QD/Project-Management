import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";

/** Permission that guards the org-wide cost code catalogue (UI, action and RLS). */
export const COST_CODE_MANAGE_PERMISSION = "budget.manage";

/**
 * Cost codes are an org-wide catalogue, so adding one needs budget.manage.
 * Project Managers hold project-scoped budget.edit only and do not qualify.
 */
export function canManageCostCodes(
  session: SessionPayload | null | undefined
): boolean {
  return hasPermission(session, COST_CODE_MANAGE_PERMISSION);
}
