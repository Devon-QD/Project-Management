"use client";

import type { ReactNode } from "react";

import {
  isTeamWriteKey,
  isWritePermissionKey,
} from "@/lib/permissions/project-acl-keys";
import { roleHasPermission } from "@/lib/permissions/matrix";
import { useProjectAcl } from "@/modules/projects/project-acl-context";

type CanProps = {
  permission: string;
  /** One role name/id, or every role for dual-role OR checks. */
  role: string | string[];
  amount?: number;
  scopeNeeded?: "own" | "project" | "all";
  fallback?: ReactNode;
  children: ReactNode;
};

function roleList(role: string | string[]): string[] {
  return (Array.isArray(role) ? role : [role]).filter(Boolean);
}

function anyRoleAllows(
  roles: string[],
  permission: string,
  opts?: { amount?: number; scopeNeeded?: "own" | "project" | "all" }
) {
  return roles.some((r) => roleHasPermission(r, permission, opts));
}

/**
 * UI gate only — never the sole security control.
 * Server Actions must call requirePermission().
 */
export function Can({
  permission,
  role,
  amount,
  scopeNeeded,
  fallback = null,
  children,
}: CanProps) {
  const { canWrite } = useProjectAcl();
  const roles = roleList(role);
  if (isWritePermissionKey(permission) && !canWrite) {
    return <>{fallback}</>;
  }
  if (anyRoleAllows(roles, permission, { amount, scopeNeeded })) {
    return <>{children}</>;
  }
  if (
    canWrite &&
    !anyRoleAllows(roles, permission) &&
    isTeamWriteKey(permission)
  ) {
    return <>{children}</>;
  }
  return <>{fallback}</>;
}
