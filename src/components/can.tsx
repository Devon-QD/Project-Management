"use client";

import type { ReactNode } from "react";

import { roleHasPermission } from "@/lib/permissions/matrix";

type CanProps = {
  permission: string;
  role: string;
  amount?: number;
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
  fallback = null,
  children,
}: CanProps) {
  if (!roleHasPermission(role, permission, { amount })) {
    return <>{fallback}</>;
  }
  return <>{children}</>;
}
