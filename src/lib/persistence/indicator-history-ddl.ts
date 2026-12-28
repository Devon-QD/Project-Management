/**
 * Each project's earned-value figures, one row per project and day (written
 * by src/modules/budget/indicator-history.ts). Read with SQL when a page
 * asks, not kept in RAM: it grows by a row per project every day, and every
 * worker would hold all of it. Backups dump every table, this one too.
 *
 * Money and % are always kept; an index that could not be worked out that
 * day (no cost posted, plan not started) is null, never 1.00.
 */
export const INDICATOR_HISTORY_DDL = `
CREATE TABLE IF NOT EXISTS project_indicator_history (
  project_id text NOT NULL,
  day date NOT NULL,
  org_id text,
  as_of date NOT NULL,
  method text NOT NULL,
  baseline_name text,
  health text NOT NULL,
  overdue integer NOT NULL,
  pct_planned double precision NOT NULL,
  pct_earned double precision NOT NULL,
  bac double precision NOT NULL,
  pv double precision NOT NULL,
  ev double precision NOT NULL,
  ac double precision NOT NULL,
  spi double precision,
  cpi double precision,
  tcpi double precision,
  eac double precision,
  es_days double precision,
  at_days double precision,
  planned_days double precision,
  spi_t double precision,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, day)
);
`;
