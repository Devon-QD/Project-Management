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
  role: string;
  amount?: number;
  scopeNeeded?: "own" | "project" | "all";
  fallback?: ReactNode;
  children: ReactNode;
};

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
  if (isWritePermissionKey(permission) && !canWrite) {
    return <>{fallback}</>;
  }
  if (roleHasPermission(role, permission, { amount, scopeNeeded })) {
    return <>{children}</>;
  }
  if (
    canWrite &&
    !roleHasPermission(role, permission) &&
    isTeamWriteKey(permission)
  ) {
    return <>{children}</>;
  }
  return <>{fallback}</>;
}
