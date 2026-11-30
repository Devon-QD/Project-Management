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
import { getMaster } from "@/modules/schedule/master-store";

const PROJECT_LOOKUP_KEYS = new Set(["projects", "project_members", "tasks"]);
const MASTER_LOOKUP_KEYS = new Set([
  "master_schedules",
  "master_schedule_members",
  "master_interface_links",
]);
/** 8 workers: import flush → hard-nav can land on a cold worker before LISTEN. */
const MISS_RELOADS = 10;
/**
 * Import can flush hundreds of rows while peers catch LISTEN. Allow up to
 * ~6s of flush + backoff before giving up (was ~4 × 50–150ms).
 */
const COMMIT_ATTEMPTS = 12;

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
    // Direct SQL proof — reload can race LISTEN and briefly miss a row
    // that is already committed.
    if (await projectRowInSql(id)) {
      await reloadSqlCollections(PROJECT_LOOKUP_KEYS, { force: true });
      hit = getProject(id);
      if (hit) return hit;
    }
    if (i < MISS_RELOADS - 1) {
      await new Promise((r) => setTimeout(r, Math.min(400, 50 * (i + 1))));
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

/** Project + at least one membership — needed for non-admin ACL on peers. */
async function projectReadyInSql(id: string): Promise<boolean> {
  const db = persistenceDb();
  if (!db || db.kind !== "pg") return getProject(id) != null;
  const res = await db.query(
    `SELECT 1 AS ok
       FROM projects p
      WHERE p.id = $1
        AND p.deleted_at IS NULL
        AND EXISTS (
          SELECT 1 FROM project_members m WHERE m.project_id = p.id
        )
      LIMIT 1`,
    [id]
  );
  if (res.rows.length > 0) return true;
  // Fall back to project-only — some creates may not attach members yet.
  return projectRowInSql(id);
}

/**
 * Flush RAM → Postgres, then prove the row is in SQL (direct SELECT — do not
 * rely on reloadSqlCollections, which can race LISTEN and wipe unflushed
 * creates). Call before returning a new project id used in location.assign.
 */
export async function commitLiveProject(id: string): Promise<boolean> {
  for (let i = 0; i < COMMIT_ATTEMPTS; i++) {
    await flushPersistence(null);
    if (await projectReadyInSql(id)) {
      if (!getProject(id)) {
        await reloadSqlCollections(PROJECT_LOOKUP_KEYS, { force: true });
      }
      // Short settle so LISTEN/NOTIFY can reach other workers before hard-nav.
      await new Promise((r) => setTimeout(r, 120));
      if (await projectReadyInSql(id)) {
        if (!getProject(id)) {
          await reloadSqlCollections(PROJECT_LOOKUP_KEYS, { force: true });
        }
        return true;
      }
    }
    if (i < COMMIT_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, Math.min(500, 75 * (i + 1))));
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

async function masterRowInSql(id: string): Promise<boolean> {
  const db = persistenceDb();
  if (!db || db.kind !== "pg") return getMaster(id) != null;
  const res = await db.query(
    `SELECT 1 AS ok FROM master_schedules WHERE id = $1 LIMIT 1`,
    [id]
  );
  return res.rows.length > 0;
}

/**
 * Flush master + members to SQL and prove the row exists before hard-nav to
 * /masters/{id} (same 8-worker race as projects).
 */
export async function commitLiveMaster(id: string): Promise<boolean> {
  for (let i = 0; i < COMMIT_ATTEMPTS; i++) {
    await flushPersistence(null);
    if (await masterRowInSql(id)) {
      if (!getMaster(id)) {
        await reloadSqlCollections(MASTER_LOOKUP_KEYS, { force: true });
      }
      await new Promise((r) => setTimeout(r, 120));
      if (await masterRowInSql(id)) {
        if (!getMaster(id)) {
          await reloadSqlCollections(MASTER_LOOKUP_KEYS, { force: true });
        }
        return true;
      }
    }
    if (i < COMMIT_ATTEMPTS - 1) {
      await new Promise((r) => setTimeout(r, Math.min(500, 75 * (i + 1))));
    }
  }
  return false;
}

/** RAM-first, then forced SQL reloads — never cache a master miss. */
export async function resolveLiveMaster(id: string) {
  await connection();
  let hit = getMaster(id);
  if (hit) return hit;
  for (let i = 0; i < MISS_RELOADS; i++) {
    await reloadSqlCollections(MASTER_LOOKUP_KEYS, { force: true });
    hit = getMaster(id);
    if (hit) return hit;
    if (await masterRowInSql(id)) {
      await reloadSqlCollections(MASTER_LOOKUP_KEYS, { force: true });
      hit = getMaster(id);
      if (hit) return hit;
    }
    if (i < MISS_RELOADS - 1) {
      await new Promise((r) => setTimeout(r, Math.min(400, 50 * (i + 1))));
    }
  }
  return null;
}
