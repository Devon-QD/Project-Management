import { redirect } from "next/navigation";

import {
  hasPermission,
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import type { SessionPayload } from "@/lib/auth/session";

/** Soft gate for pages — redirect home instead of crashing. */
export async function requirePermissionOrRedirect(
  session: SessionPayload,
  key: string,
  fallback = "/"
) {
  if (hasPermission(session, key)) return;
  try {
    await requirePermission(session, key);
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      redirect(fallback);
    }
    throw err;
  }
}
