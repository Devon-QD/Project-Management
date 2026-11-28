import type { SessionPayload } from "@/lib/auth/session";
import { portalHomeForEmail } from "@/lib/auth/portal-home";
import { projectForSession } from "@/modules/projects/resolve";
import { listPortalUsers, type PortalUser } from "@/modules/extend/store";

export type PortalKind = "client" | "subcontractor";

export { portalHomeForEmail };

export function portalKindFromPath(segment: "client" | "sub"): PortalKind {
  return segment === "sub" ? "subcontractor" : "client";
}

export function portalPath(kind: PortalKind) {
  return kind === "subcontractor" ? "/portal/sub" : "/portal/client";
}

export function portalUserForSession(
  session: Pick<SessionPayload, "org_id" | "email">,
  portal: PortalKind
): PortalUser | null {
  return (
    listPortalUsers().find(
      (p) =>
        p.org_id === session.org_id &&
        p.portal === portal &&
        p.email.toLowerCase() === session.email.trim().toLowerCase()
    ) ?? null
  );
}

/**
 * Resolve portal data for a signed-in user.
 * Invited portal emails are scoped to `portal_users.project_ids`.
 * Staff may preview a scoped portal when a portal row exists for the org.
 */
export function resolvePortalAccess(
  session: Pick<SessionPayload, "org_id" | "email" | "role_name">,
  portal: PortalKind,
  rawProjectId?: string | null
): { projectId: string; portalUser: PortalUser | null; preview: boolean } | null {
  const own = portalUserForSession(session, portal);
  const orgPortals = listPortalUsers().filter(
    (p) => p.org_id === session.org_id && p.portal === portal
  );
  const portalUser = own ?? orgPortals[0] ?? null;
  if (!portalUser) return null;

  const allowed = new Set(
    (own ?? portalUser).project_ids.filter(Boolean)
  );
  if (!allowed.size) return null;

  const explicit = projectForSession(session, rawProjectId ?? "");
  const projectId =
    explicit && allowed.has(explicit.id)
      ? explicit.id
      : [...allowed][0]!;

  return {
    projectId,
    portalUser: own ?? portalUser,
    preview: !own,
  };
}

export function portalEntitlements(kind: PortalKind) {
  if (kind === "client") {
    return { tasks: false, rfis: true, punch: true, submittals: false };
  }
  return { tasks: false, rfis: false, punch: true, submittals: true };
}
