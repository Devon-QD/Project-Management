/**
 * Background schedule import jobs (1.27.0). One row per preview / compare /
 * apply run. The queue is cluster-wide: workers claim the oldest queued job
 * under an advisory lock, so at most PM_TU_IMPORT_CONCURRENCY run at once
 * across every worker, and a crashed worker's jobs are failed by heartbeat.
 */
export const IMPORT_JOBS_DDL = `
CREATE TABLE IF NOT EXISTS schedule_import_jobs (
  id text PRIMARY KEY,
  org_id text NOT NULL,
  user_id text NOT NULL,
  project_id text,
  kind text NOT NULL,
  status text NOT NULL,
  phase text NOT NULL DEFAULT '',
  done bigint NOT NULL DEFAULT 0,
  total bigint NOT NULL DEFAULT 0,
  upload_id text,
  file_sha256 text,
  dedupe_key text,
  input jsonb,
  result jsonb,
  error text,
  error_code text,
  cancel_requested boolean NOT NULL DEFAULT false,
  worker text,
  heartbeat_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS schedule_import_jobs_queue_idx ON schedule_import_jobs (status, created_at);
CREATE INDEX IF NOT EXISTS schedule_import_jobs_user_idx ON schedule_import_jobs (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS schedule_import_jobs_active_dedupe
  ON schedule_import_jobs (dedupe_key) WHERE status IN ('queued', 'running');
`;
