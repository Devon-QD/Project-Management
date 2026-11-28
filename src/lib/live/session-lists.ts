import { connection } from "next/server";

import {
  ensureSqlSotHydrated,
  reloadSqlCollections,
} from "@/lib/persistence/sync";

/**
 * Collections behind My Work, portfolio, inbox, and the sessions list.
 * Reloads SQL when this worker's 250ms SoT window is stale. Does not force
 * through LISTEN/NOTIFY reloads (that transport is owned elsewhere).
 * Always hydrates first so an evicted worker cannot render [] on refresh.
 */
export function sessionListCollectionKeys() {
  return new Set<string>([
    "tasks",
    "notifications",
    "projects",
    "project_members",
    "user_sessions",
  ]);
}

export async function reloadLiveSessionLists() {
  await connection();
  await ensureSqlSotHydrated();
  await reloadSqlCollections(sessionListCollectionKeys());
}
