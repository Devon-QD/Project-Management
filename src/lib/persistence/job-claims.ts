import "server-only";

import { persistenceDb } from "@/lib/persistence/sync";

/**
 * Every worker runs the local timer, so each scheduled job is claimed in the
 * database first: one worker gets the run, the others skip it.
 */
const DDL = `CREATE TABLE IF NOT EXISTS job_claims (
  job text NOT NULL,
  run_key text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job, run_key)
)`;

/** Run `work` once per `job` + `runKey`. Null when another worker has it. */
export async function runOnce<T>(
  job: string,
  runKey: string,
  work: () => Promise<T>
): Promise<T | null> {
  const db = persistenceDb();
  if (!db) return work();
  await db.query(DDL);
  await db.query("DELETE FROM job_claims WHERE claimed_at < now() - interval '30 days'");
  const { rows } = await db.query(
    "INSERT INTO job_claims (job, run_key) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING job",
    [job, runKey]
  );
  if (!rows.length) return null;
  try {
    return await work();
  } catch (err) {
    // Not done: let the next tick try again.
    await db
      .query("DELETE FROM job_claims WHERE job = $1 AND run_key = $2", [job, runKey])
      .catch(() => undefined);
    throw err;
  }
}
