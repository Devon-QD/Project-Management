import type { SessionPayload } from "@/lib/auth/session";
import {
  canViewProject,
  filterVisibleProjects,
} from "@/lib/permissions/project-acl";
import { getProject, listProjects } from "@/modules/projects/store";

type ResolveSession = Pick<SessionPayload, "org_id"> &
  Partial<Pick<SessionPayload, "sub" | "role_name" | "role_id">>;

/** The project named by user input, if it exists in the caller's org and they may open it. */
export function projectForSession(
  session: ResolveSession,
  raw: FormDataEntryValue | string | null | undefined
) {
  const id = typeof raw === "string" ? raw.trim() : "";
  if (!id) return null;
  const project = getProject(id);
  if (!project || project.org_id !== session.org_id) return null;
  if (
    session.sub &&
    session.role_name &&
    session.role_id &&
    !canViewProject(
      {
        sub: session.sub,
        role_name: session.role_name,
        role_id: session.role_id,
      },
      project.id
    )
  ) {
    return null;
  }
  return project;
}

/** Explicit project param, else the first visible org project. Never a hidden fallback. */
export function bundleProjectForSession(
  session: ResolveSession,
  projectId?: string | null
) {
  const explicit = projectForSession(session, projectId ?? "");
  if (explicit) return explicit;
  if (!session.sub || !session.role_name) return null;
  const visible = filterVisibleProjects(
    {
      sub: session.sub,
      role_name: session.role_name,
      role_id: session.role_id ?? "",
    },
    listProjects().filter((p) => p.org_id === session.org_id)
  );
  return visible.sort((a, b) => a.name.localeCompare(b.name))[0] ?? null;
}
