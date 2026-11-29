import { cookies } from "next/headers";
import { connection } from "next/server";
import { notFound } from "next/navigation";

import { SESSION_COOKIE } from "@/lib/auth/constants";
import type { SessionPayload } from "@/lib/auth/session";
import { verifySession } from "@/lib/auth/session";
import { canViewProject } from "@/lib/permissions/project-acl";
import {
  flushPersistence,
  persistenceDb,
  reloadSqlCollections,
} from "@/lib/persistence/sync";
import { getProject } from "@/modules/projects/store";

const PROJECT_LOOKUP_KEYS = new Set(["projects", "project_members", "tasks"]);
/** 8 workers: import flush → hard-nav can land on a cold worker before LISTEN. */
const MISS_RELOADS = 8;

/**
 * Never remember a miss. RAM-first for same-worker creates, then forced
 * SQL reloads so the other workers see a project that just landed.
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
      await new Promise((r) => setTimeout(r, 50 * (i + 1)));
    }
  }
  return null;
}

async function projectRowInSql(id: string): Promise<boolean> {
  const db = persistenceDb();
  if (!db || db.kind !== "pg") return getProject(id) != null;
  const res = await db.query(
    `SELECT 1 AS ok FROM projects WHERE id = $1 AND deleted_at IS NULL LIMIT 1`,
    [id]
  );
  return res.rows.length > 0;
}

/**
 * Flush RAM → Postgres, then prove the row is in SQL (direct SELECT — do not
 * rely on reloadSqlCollections, which can race LISTEN and wipe unflushed
 * creates). Call before returning a new project id used in location.assign.
 */
export async function commitLiveProject(id: string): Promise<boolean> {
  for (let i = 0; i < 4; i++) {
    await flushPersistence(null);
    if (await projectRowInSql(id)) {
      if (!getProject(id)) {
        await reloadSqlCollections(PROJECT_LOOKUP_KEYS, { force: true });
      }
      return true;
    }
    if (i < 3) {
      await new Promise((r) => setTimeout(r, 50 * (i + 1)));
    }
  }
  return false;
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
