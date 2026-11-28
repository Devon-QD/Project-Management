import { cookies } from "next/headers";
import { connection } from "next/server";
import { notFound } from "next/navigation";

import { SESSION_COOKIE } from "@/lib/auth/constants";
import type { SessionPayload } from "@/lib/auth/session";
import { verifySession } from "@/lib/auth/session";
import { canViewProject } from "@/lib/permissions/project-acl";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { getProject } from "@/modules/projects/store";

const PROJECT_LOOKUP_KEYS = new Set(["projects", "project_members", "tasks"]);
const MISS_RELOADS = 4;

/**
 * Never remember a miss. RAM-first for same-worker creates, then forced
 * SQL reloads so the other 5 workers see a project that just landed.
 * A 404 is request-scoped only — the next GET always retries SQL.
 */
export async function resolveLiveProject(id: string) {
  await connection();
  let hit = getProject(id);
  if (hit) return hit;
  for (let i = 0; i < MISS_RELOADS; i++) {
    await reloadSqlCollections(PROJECT_LOOKUP_KEYS, { force: true });
    hit = getProject(id);
    if (hit) return hit;
    if (i < MISS_RELOADS - 1) {
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
  return null;
}

export async function requireProjectOrNotFound(
  id: string,
  session?: Pick<SessionPayload, "sub" | "role_name" | "role_id"> | null
) {
  const project = await resolveLiveProject(id);
  if (!project) notFound();
  const actor =
    session ??
    (await verifySession((await cookies()).get(SESSION_COOKIE)?.value));
  if (!actor) notFound();
  if (
    "mfa_required" in actor &&
    actor.mfa_required &&
    "mfa_ok" in actor &&
    !actor.mfa_ok
  ) {
    notFound();
  }
  if (!canViewProject(actor, id)) notFound();
  return project;
}
