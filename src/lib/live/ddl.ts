/** Cluster-wide live cursor. LISTEN/NOTIFY carries the same rows. */
export const LIVE_EVENTS_DDL = `
CREATE TABLE IF NOT EXISTS live_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  org_id text,
  project_id text,
  topic text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  actor_id text
);
CREATE INDEX IF NOT EXISTS live_events_seq_idx ON live_events (seq DESC);
CREATE INDEX IF NOT EXISTS live_events_project_idx ON live_events (project_id, seq DESC);
`;
