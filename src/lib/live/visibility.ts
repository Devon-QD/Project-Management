import "server-only";

import type { SessionPayload } from "@/lib/auth/session";
import type { LiveEvent } from "@/lib/live/types";
import { canViewProject } from "@/lib/permissions/project-acl";

/**
 * Live events carry only ids, but a project id + entity id still says
 * "someone is working on X". Only fan out events from the viewer's org on
 * projects the viewer can open.
 */
export function liveEventVisible(
  session: SessionPayload,
  event: LiveEvent
): boolean {
  if (event.orgId && event.orgId !== session.org_id) return false;
  if (!event.projectId) return true;
  try {
    return canViewProject(session, event.projectId);
  } catch {
    return false;
  }
}
