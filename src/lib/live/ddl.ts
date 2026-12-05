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
-- Who is viewing / editing a record (see src/lib/live/presence.ts).
CREATE TABLE IF NOT EXISTS user_presence (
  user_id text NOT NULL,
  tab_id text NOT NULL,
  org_id text NOT NULL,
  user_name text NOT NULL,
  user_role text,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  editing boolean NOT NULL DEFAULT false,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, tab_id)
);
CREATE INDEX IF NOT EXISTS user_presence_entity_idx ON user_presence (entity_type, entity_id, seen_at DESC);
-- Project presence (1.13.0): which tab they are on, and the browser whose
-- live stream keeps the row fresh (no per-tab heartbeat).
ALTER TABLE user_presence ADD COLUMN IF NOT EXISTS view_label text;
ALTER TABLE user_presence ADD COLUMN IF NOT EXISTS browser_id text;
`;
