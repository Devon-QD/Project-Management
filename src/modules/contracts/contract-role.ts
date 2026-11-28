import "server-only";

import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";
import { listParties, type ProjectContract } from "@/modules/contracts/store";

export type ContractAction =
  | "view"
  | "create_claim"
  | "issue_notice"
  | "manage_profile";

export function requireContractPermission(
  session: SessionPayload,
  permission: string,
  contract: ProjectContract
) {
  if (!hasPermission(session, permission, { projectId: contract.project_id })) {
    return false;
  }
  return true;
}

export function userHoldsContractRole(
  contractId: string,
  userId: string,
  roleKey?: string | null
) {
  if (!roleKey) return true;
  const parties = listParties(contractId).filter((p) => p.is_our_side);
  const roleIds = parties.map((p) => p.role_id);
  void roleIds;
  return parties.some((p) => p.user_id === userId);
}