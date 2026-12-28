import { randomUUID } from "node:crypto";

import {
  AUDIT_CHAIN_DDL,
  appendAuditRows,
} from "@/lib/audit/chain";
import { getDb, type Db, type Exclusive, type Queryable } from "@/lib/persistence/db";
import { hardwareLimits } from "@/lib/persistence/hardware";
import { applyOrgRls } from "@/lib/persistence/rls";
import {
  ENTITY_SPECS,
  PROMOTED_COLLECTION_KEYS,
  SPEC_BY_KEY,
  type ChildSpec,
  type ColType,
  type EntitySpec,
} from "@/lib/persistence/schema";
import { LIVE_EVENTS_DDL } from "@/lib/live/ddl";
import { IMPORT_JOBS_DDL } from "@/lib/persistence/import-jobs-ddl";
import { INDICATOR_HISTORY_DDL } from "@/lib/persistence/indicator-history-ddl";
import { publishLiveFromOps } from "@/lib/live/publish";
import { publishTalk, takeQueuedTalk } from "@/lib/live/talk";
import { topicFromCollection } from "@/lib/live/types";
import {
  attachPromotedChildren,
  clearEvictionOfUnopened,
  isTouchKick,
  lockDemoSeedMode,
  persistGlobal,
  rehydrateContainersFromSnapshot,
  type PendingAudit,
  type PersistedContainer,
  type Row,
} from "@/lib/persistence/state";
import { NotSavedError } from "@/lib/persistence/not-saved";

const PG_TYPE: Record<ColType, string> = {
  text: "text",
  int: "integer",
  bigint: "bigint",
  float: "double precision",
  bool: "boolean",
  date: "date",
  ts: "timestamptz",
  json: "jsonb",
};

const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

// ---------------------------------------------------------------- DDL

export const AUDIT_DDL = `
CREATE TABLE IF NOT EXISTS audit_log (
  id text PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  occurred_at timestamptz NOT NULL,
  org_id text,
  actor_id text,
  actor_name text,
  actor_email text,
  actor_role text,
  source text NOT NULL,
  module text NOT NULL,
  action text NOT NULL,
  event_key text,
  entity_type text NOT NULL,
  entity_id text,
  entity_label text,
  project_id text,
  before_data jsonb,
  after_data jsonb,
  changed_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  ip text,
  user_agent text,
  session_id text,
  request_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash text,
  hash text NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_log_occurred_idx ON audit_log (occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_log_actor_idx ON audit_log (actor_id);
CREATE INDEX IF NOT EXISTS audit_log_entity_idx ON audit_log (entity_type, entity_id);
CREATE INDEX IF NOT EXISTS audit_log_project_idx ON audit_log (project_id);
CREATE INDEX IF NOT EXISTS audit_log_action_idx ON audit_log (action);
CREATE OR REPLACE FUNCTION audit_log_append_only() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END $$;
DROP TRIGGER IF EXISTS audit_log_no_update ON audit_log;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
${AUDIT_CHAIN_DDL}CREATE TABLE IF NOT EXISTS collection_generations (
  key text PRIMARY KEY,
  gen bigint NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS persisted_collections (
  key text PRIMARY KEY,
  initialized_at timestamptz NOT NULL DEFAULT now()
);
`;

function childPkCols(child: ChildSpec) {
  return child.kind === "kv"
    ? [child.parentColumn, child.keyColumn]
    : [child.parentColumn, "position"];
}

export function tableDdl(spec: EntitySpec): string[] {
  const cols = Object.entries(spec.columns).map(
    ([c, t]) => `${q(c)} ${PG_TYPE[t]}${c === spec.pk ? " NOT NULL" : ""}`
  );
  const out = [
    `CREATE TABLE IF NOT EXISTS ${q(spec.table)} (${cols.join(", ")}, sort_order integer NOT NULL DEFAULT 0, extra jsonb, PRIMARY KEY (${q(spec.pk)}))`,
    ...Object.entries(spec.columns).map(
      ([c, t]) =>
        `ALTER TABLE ${q(spec.table)} ADD COLUMN IF NOT EXISTS ${q(c)} ${PG_TYPE[t]}`
    ),
  ];
  for (const child of spec.children ?? []) {
    const childCols =
      child.kind === "scalar"
        ? [`${q(child.valueColumn)} ${PG_TYPE[child.valueType]}`]
        : child.kind === "kv"
          ? [
              `${q(child.keyColumn)} text NOT NULL`,
              `${q(child.valueColumn)} text`,
            ]
          : Object.entries(child.columns).map(
              ([c, t]) => `${q(c)} ${PG_TYPE[t]}`
            );
    out.push(
      `CREATE TABLE IF NOT EXISTS ${q(child.table)} (${q(child.parentColumn)} text NOT NULL, position integer NOT NULL, ${childCols.join(", ")}${child.kind === "object" ? ", extra jsonb" : ""}, PRIMARY KEY (${childPkCols(child).map(q).join(", ")}))`
    );
    if (child.kind === "object") {
      out.push(
        `ALTER TABLE ${q(child.table)} ADD COLUMN IF NOT EXISTS extra jsonb`
      );
      for (const [c, t] of Object.entries(child.columns)) {
        out.push(
          `ALTER TABLE ${q(child.table)} ADD COLUMN IF NOT EXISTS ${q(c)} ${PG_TYPE[t]}`
        );
      }
    }
  }
  for (const u of spec.uniques ?? []) {
    out.push(
      `CREATE UNIQUE INDEX IF NOT EXISTS ${q(`${spec.table}_${u.join("_")}_key`)} ON ${q(spec.table)} (${u.map(q).join(", ")})`
    );
  }
  const indexed = new Set<string>([
    spec.pk,
    ...(spec.fks ?? []).map((fk) => fk.column),
  ]);
  for (const fk of spec.fks ?? []) {
    out.push(
      `CREATE INDEX IF NOT EXISTS ${q(`${spec.table}_${fk.column}_idx`)} ON ${q(spec.table)} (${q(fk.column)})`
    );
  }
  for (const col of ["org_id", "parent_id", "deleted_at", "user_id", "task_id"] as const) {
    if (!(col in spec.columns) || indexed.has(col)) continue;
    out.push(
      `CREATE INDEX IF NOT EXISTS ${q(`${spec.table}_${col}_idx`)} ON ${q(spec.table)} (${q(col)})`
    );
    indexed.add(col);
  }
  for (const child of spec.children ?? []) {
    if (child.kind !== "object") continue;
    const childIndexed = new Set<string>([child.parentColumn, "position"]);
    for (const fk of child.fks ?? []) {
      out.push(
        `CREATE INDEX IF NOT EXISTS ${q(`${child.table}_${fk.column}_idx`)} ON ${q(child.table)} (${q(fk.column)})`
      );
      childIndexed.add(fk.column);
    }
    for (const col of Object.keys(child.columns)) {
      if (!col.endsWith("_id") || childIndexed.has(col)) continue;
      out.push(
        `CREATE INDEX IF NOT EXISTS ${q(`${child.table}_${col}_idx`)} ON ${q(child.table)} (${q(col)})`
      );
      childIndexed.add(col);
    }
  }
  return out;
}

export type FkDef = {
  name: string;
  table: string;
  column: string;
  ref: string;
  refColumn: string;
  onDelete?: string;
};

export function foreignKeys(): FkDef[] {
  const out: FkDef[] = [];
  for (const spec of ENTITY_SPECS) {
    for (const fk of spec.fks ?? []) {
      const refSpec = ENTITY_SPECS.find((s) => s.table === fk.ref);
      out.push({
        name: `${spec.table}_${fk.column}_fkey`,
        table: spec.table,
        column: fk.column,
        ref: fk.ref,
        refColumn: fk.refColumn ?? refSpec?.pk ?? "id",
        onDelete: fk.onDelete,
      });
    }
    for (const child of spec.children ?? []) {
      if (child.kind === "object") {
        for (const fk of child.fks ?? []) {
          const refSpec = ENTITY_SPECS.find((s) => s.table === fk.ref);
          out.push({
            name: `${child.table}_${fk.column}_fkey`,
            table: child.table,
            column: fk.column,
            ref: fk.ref,
            refColumn: fk.refColumn ?? refSpec?.pk ?? "id",
            onDelete: fk.onDelete,
          });
        }
      }
      out.push({
        name: `${child.table}_${child.parentColumn}_fkey`,
        table: child.table,
        column: child.parentColumn,
        ref: spec.table,
        refColumn: spec.pk,
        onDelete: "cascade",
      });
    }
  }
  return out;
}

/**
 * Idempotent row repairs that must run after DDL and before FKs are added,
 * so legacy values that would violate a new FK are fixed rather than lost.
 */
const DATA_FIXUPS: { name: string; sql: string }[] = [
  {
    name: "company_compliance_docs.company_id -> companies",
    sql: `UPDATE company_compliance_docs d
      SET company_id = (
        SELECT c.id FROM companies c
        WHERE c.org_id = d.org_id AND lower(c.name) = lower(d.company_name) AND c.deleted_at IS NULL
        ORDER BY c.id LIMIT 1)
      WHERE d.company_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = d.company_id)`,
  },
  {
    name: "tasks.baseline_start/baseline_due <- current dates",
    sql: `UPDATE tasks
      SET baseline_start = start_date, baseline_due = end_date
      WHERE baseline_start IS NULL AND baseline_due IS NULL
        AND (start_date IS NOT NULL OR end_date IS NOT NULL)`,
  },
  {
    name: "projects.procurement_enabled defaults true",
    sql: `UPDATE projects
      SET procurement_enabled = true
      WHERE procurement_enabled IS NULL`,
  },
  {
    name: "projects.procurement_on_schedule defaults true",
    sql: `UPDATE projects
      SET procurement_on_schedule = true
      WHERE procurement_on_schedule IS NULL`,
  },
  {
    name: "task_dependencies.type/lag_days defaults (FS, 0)",
    sql: `UPDATE task_dependencies
      SET type = COALESCE(type, 'FS'), lag_days = COALESCE(lag_days, 0)
      WHERE type IS NULL OR lag_days IS NULL`,
  },
  {
    name: "projects.client_company_id unknown -> null",
    sql: `UPDATE projects p
      SET client_company_id = NULL
      WHERE p.client_company_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM companies c WHERE c.id = p.client_company_id)`,
  },
  {
    name: "cost_entries.po_id unknown -> null",
    sql: `UPDATE cost_entries e
      SET po_id = NULL
      WHERE e.po_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM purchase_orders p WHERE p.id = e.po_id)`,
  },
  {
    name: "tasks.parent_id unknown -> null",
    sql: `UPDATE tasks t
      SET parent_id = NULL
      WHERE t.parent_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM tasks p WHERE p.id = t.parent_id)`,
  },
  {
    name: "tasks of deleted projects inherit deleted_at",
    sql: `UPDATE tasks t
      SET deleted_at = p.deleted_at
      FROM projects p
      WHERE t.project_id = p.id
        AND p.deleted_at IS NOT NULL
        AND t.deleted_at IS NULL`,
  },
  {
    name: "task_dependencies orphan predecessors dropped",
    sql: `DELETE FROM task_dependencies d
      WHERE d.depends_on_task_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = d.depends_on_task_id)`,
  },
  {
    name: "task_status_events orphan task_id dropped",
    sql: `DELETE FROM task_status_events e
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.task_id)`,
  },
  {
    name: "task_date_changes orphan task_id dropped",
    sql: `DELETE FROM task_date_changes e
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.task_id)`,
  },
  {
    name: "task_status_updates orphan task_id dropped",
    sql: `DELETE FROM task_status_updates e
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.task_id)`,
  },
  {
    name: "task_risk_episodes orphan task_id dropped",
    sql: `DELETE FROM task_risk_episodes e
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.task_id)`,
  },
  {
    name: "input_requests orphan task_id dropped",
    sql: `DELETE FROM input_requests e
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.task_id)`,
  },
  {
    name: "project_handover_notes.task_id unknown -> null",
    sql: `UPDATE project_handover_notes n
      SET task_id = NULL
      WHERE n.task_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = n.task_id)`,
  },
  {
    name: "project_handover_notes orphan project_id dropped",
    sql: `DELETE FROM project_handover_notes n
      WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = n.project_id)`,
  },
  {
    name: "project_handover_reads orphan project_id dropped",
    sql: `DELETE FROM project_handover_reads r
      WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = r.project_id)`,
  },
  {
    name: "meeting_note_task_links orphan task_id dropped",
    sql: `DELETE FROM meeting_note_task_links e
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = e.task_id)`,
  },
  {
    name: "task_comments orphan task_id dropped",
    sql: `DELETE FROM task_comments c
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = c.task_id)`,
  },
  {
    name: "task_checklist_items orphan task_id dropped",
    sql: `DELETE FROM task_checklist_items c
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = c.task_id)`,
  },
  {
    name: "task_dependencies orphan task_id dropped",
    sql: `DELETE FROM task_dependencies d
      WHERE NOT EXISTS (SELECT 1 FROM tasks t WHERE t.id = d.task_id)`,
  },
  {
    name: "org_id project_members from projects",
    sql: `UPDATE project_members t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id schedule_baselines from projects",
    sql: `UPDATE schedule_baselines t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id schedule_calendars from projects",
    sql: `UPDATE schedule_calendars t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id schedule_resources from projects",
    sql: `UPDATE schedule_resources t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id schedule_assignments from projects",
    sql: `UPDATE schedule_assignments t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id schedule_assignment_days from projects",
    sql: `UPDATE schedule_assignment_days t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id task_segments from projects",
    sql: `UPDATE task_segments t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id schedule_scenario_overtime from projects",
    sql: `UPDATE schedule_scenario_overtime t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id master_schedule_members from projects",
    sql: `UPDATE master_schedule_members t SET org_id = p.org_id FROM projects p WHERE t.project_id = p.id AND t.org_id IS NULL AND p.org_id IS NOT NULL`,
  },
  {
    name: "org_id master_interface_links from masters",
    sql: `UPDATE master_interface_links t SET org_id = m.org_id FROM master_schedules m WHERE t.master_id = m.id AND t.org_id IS NULL AND m.org_id IS NOT NULL`,
  },
  {
    name: "org_id schedule_scenario_dates from scenarios",
    sql: `UPDATE schedule_scenario_dates t SET org_id = s.org_id FROM schedule_scenarios s WHERE t.scenario_id = s.id AND t.org_id IS NULL AND s.org_id IS NOT NULL`,
  },
  {
    name: "org_id task_contract_links from tasks",
    sql: `UPDATE task_contract_links t SET org_id = k.org_id FROM tasks k WHERE t.task_id = k.id AND t.org_id IS NULL AND k.org_id IS NOT NULL`,
  },
  {
    name: "promote schedule_import_batches extra columns",
    sql: `UPDATE schedule_import_batches SET
        mode = COALESCE(mode, extra->>'mode'),
        backup_file_id = COALESCE(backup_file_id, extra->>'backup_file_id'),
        replaced_task_ids = COALESCE(replaced_task_ids, extra->'replaced_task_ids'),
        updated_task_ids = COALESCE(updated_task_ids, extra->'updated_task_ids'),
        updated_snapshots = COALESCE(updated_snapshots, extra->'updated_snapshots')
      WHERE extra IS NOT NULL AND extra <> '{}'::jsonb`,
  },
  {
    name: "strip promoted keys from schedule_import_batches extra",
    sql: `UPDATE schedule_import_batches
      SET extra = NULLIF(extra - 'mode' - 'backup_file_id' - 'replaced_task_ids' - 'updated_task_ids' - 'updated_snapshots', '{}'::jsonb)
      WHERE extra IS NOT NULL`,
  },
  {
    name: "promote contract_deadlines extra to columns",
    sql: `UPDATE contract_deadlines SET
        dates_locked = COALESCE(
          dates_locked,
          (extra->'extra'->>'dates_locked')::boolean,
          (extra->>'dates_locked')::boolean
        ),
        alerted = COALESCE(alerted, extra->'extra'->'alerted', extra->'alerted')
      WHERE extra IS NOT NULL AND extra <> '{}'::jsonb`,
  },
  {
    name: "clear nested contract_deadlines extra",
    sql: `UPDATE contract_deadlines SET extra = NULL WHERE extra IS NOT NULL`,
  },
  {
    name: "promote task_dependencies extra.id",
    sql: `UPDATE task_dependencies SET id = extra->>'id' WHERE extra ? 'id' AND (id IS NULL OR id = '')`,
  },
  {
    name: "strip task_dependencies extra.id",
    sql: `UPDATE task_dependencies SET extra = NULLIF(extra - 'id', '{}'::jsonb) WHERE extra ? 'id'`,
  },
];

/** Apply declarative DDL + FK repair. Safe to run on an empty Docker Postgres. */
export async function ensureSchema(db: Db) {
  await migrate(db);
}

async function migrate(db: Db) {
  await db.runExclusive(async (cx) => {
    await migrateExclusive(cx);
    try {
      await applyOrgRls(cx, db.kind === "pg");
      db.rls = true;
    } catch (err) {
      db.rls = false;
      console.warn("[persistence] org RLS not applied:", (err as Error).message);
    }
  });
}

async function migrateExclusive(cx: Exclusive) {
  await cx.exec(AUDIT_DDL);
  // Boot DDL / backfills may rewrite rows: every worker reloads once. The
  // `key@` counter (rows of no project) makes that a full reload where
  // collections reload per project (1.48.0): fix-ups can touch any project.
  const unattributed = ENTITY_SPECS.filter(projectScoped).map(
    (spec) => `('${projectGenerationKey(spec.key, null)}', 0)`
  );
  if (unattributed.length) {
    await cx.exec(
      `INSERT INTO collection_generations (key, gen) VALUES ${unattributed.join(", ")} ON CONFLICT (key) DO NOTHING`
    );
  }
  await cx.exec(`UPDATE collection_generations SET gen = gen + 1`);
  await cx.exec(LIVE_EVENTS_DDL);
  await cx.exec(IMPORT_JOBS_DDL);
  await cx.exec(INDICATOR_HISTORY_DDL);
  await cx.exec(
    "ALTER TABLE audit_log ADD COLUMN IF NOT EXISTS session_id text"
  );
  for (const spec of ENTITY_SPECS) {
    for (const stmt of tableDdl(spec)) await cx.exec(stmt);
  }
  for (const fix of DATA_FIXUPS) {
    try {
      await cx.exec(fix.sql);
    } catch (err) {
      console.warn(`[persistence] fixup ${fix.name} failed:`, (err as Error).message);
    }
  }
  try {
    const exists = await cx.query<{ t: string | null }>(
      "SELECT to_regclass('purchase_order_tasks') AS t"
    );
    if (exists.rows[0]?.t) {
      await cx.exec(`INSERT INTO po_task_links (id, org_id, po_id, task_id, sort_order)
        SELECT 'potl-' || t.po_id || '-' || t.task_id, p.org_id, t.po_id, t.task_id, t.position
        FROM purchase_order_tasks t
        JOIN purchase_orders p ON p.id = t.po_id
        WHERE t.task_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM po_task_links l
            WHERE l.po_id = t.po_id AND l.task_id = t.task_id
          )`);
    }
  } catch (err) {
    console.warn(
      "[persistence] fixup po_task_links from purchase_order_tasks failed:",
      (err as Error).message
    );
  }
  const existing = new Set(
    (
      await cx.query<{ conname: string }>(
        "SELECT conname FROM pg_constraint WHERE contype = 'f'"
      )
    ).rows.map((r) => r.conname)
  );
  for (const fk of foreignKeys()) {
    if (existing.has(fk.name)) continue;
    try {
      await cx.exec(
        `ALTER TABLE ${q(fk.table)} ADD CONSTRAINT ${q(fk.name)} FOREIGN KEY (${q(fk.column)}) REFERENCES ${q(fk.ref)} (${q(fk.refColumn)})${fk.onDelete ? ` ON DELETE ${fk.onDelete.toUpperCase()}` : ""} DEFERRABLE INITIALLY DEFERRED`
      );
    } catch (err) {
      console.warn(
        `[persistence] FK ${fk.name} not added:`,
        (err as Error).message
      );
    }
  }
}

// ---------------------------------------------------------------- encode / decode

function encode(type: ColType, v: unknown): unknown {
  if (v === undefined || v === null) return null;
  switch (type) {
    case "text":
      return typeof v === "string"
        ? v
        : typeof v === "object"
          ? JSON.stringify(v)
          : String(v);
    case "int":
    case "bigint": {
      const n = Number(v);
      return Number.isFinite(n) ? Math.round(n) : null;
    }
    case "float": {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    case "bool":
      return Boolean(v);
    case "date": {
      const str = String(v);
      return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : null;
    }
    case "ts": {
      const t = typeof v === "number" ? v : Date.parse(String(v));
      return Number.isFinite(t) ? new Date(t).toISOString() : null;
    }
    case "json":
      return JSON.stringify(v);
  }
}

function knownFields(spec: EntitySpec) {
  const set = new Set(Object.keys(spec.columns));
  for (const c of spec.children ?? []) set.add(c.field);
  for (const f of spec.cacheFields ?? []) set.add(f);
  return set;
}

function extraOf(row: Row, known: Set<string>) {
  const extra: Row = {};
  let any = false;
  for (const [k, v] of Object.entries(row)) {
    if (!known.has(k) && v !== undefined) {
      extra[k] = v;
      any = true;
    }
  }
  return any ? JSON.stringify(extra) : null;
}

// ------------------------------------------------------ compact RAM rows
//
// Every worker holds these rows for as long as it runs (1.48.0):
// - A row built by adding 70-odd fields one at a time becomes a hash table
//   in V8 (each task about 4.2 KB). A row copied from a template that already
//   has every field keeps V8's compact layout: 121 MiB less for 52,000 tasks.
// - Postgres hands back a new string for every value, so each row carried its
//   own copy of the project id, dates, status and so on. Rows loaded together
//   now share one copy of each short string: 37 MiB less for 52,000 tasks.

const ROW_TEMPLATES = new Map<string, Row>();

/** A new row with every column and child field present (null). */
export function blankRow(spec: EntitySpec): Row {
  let template = ROW_TEMPLATES.get(spec.key);
  if (!template) {
    const keys = [
      ...Object.keys(spec.columns),
      ...(spec.children ?? []).map((c) => c.field),
    ];
    // JSON.parse builds objects in V8's compact layout whatever their size.
    template = JSON.parse(
      JSON.stringify(Object.fromEntries(keys.map((k) => [k, null])))
    ) as Row;
    ROW_TEMPLATES.set(spec.key, template);
  }
  return { ...template };
}

type Intern = (v: unknown) => unknown;

const INTERN_MAX_LENGTH = 64;

/** One shared copy of each short string, for the rows of one load. */
function stringPool(): Intern {
  const pool = new Map<string, string>();
  return (v) => {
    if (typeof v !== "string" || v.length > INTERN_MAX_LENGTH) return v;
    const hit = pool.get(v);
    if (hit !== undefined) return hit;
    pool.set(v, v);
    return v;
  };
}

const keepAsIs: Intern = (v) => v;

function assembleRow(
  spec: EntitySpec,
  row: Row,
  children: Map<string, Map<string, Row[]>>,
  intern: Intern = keepAsIs
): Row {
  const out = blankRow(spec);
  for (const col of Object.keys(spec.columns)) out[col] = intern(row[col] ?? null);
  const id = String(row[spec.pk]);
  for (const child of spec.children ?? []) {
    const list = children.get(child.table)?.get(id) ?? [];
    if (child.kind === "scalar") {
      out[child.field] = list.map((c) => intern(c[child.valueColumn]));
    } else if (child.kind === "kv") {
      out[child.field] = Object.fromEntries(
        list.map((c) => [
          String(c[child.keyColumn]),
          intern(c[child.valueColumn] ?? ""),
        ])
      );
    } else {
      out[child.field] = list.map((c) => {
        const o: Row = {};
        for (const col of Object.keys(child.columns)) o[col] = intern(c[col] ?? null);
        if (!child.collectionKey && c.extra && typeof c.extra === "object") {
          Object.assign(o, c.extra);
        }
        return o;
      });
    }
  }
  // extra is only for fields that never got a column. Known columns / children
  // already on `out` win so a leftover extra.procurement_enabled cannot hide
  // the real projects.procurement_enabled value on existing rows.
  if (row.extra && typeof row.extra === "object") {
    for (const [k, v] of Object.entries(row.extra as Row)) {
      if (v === undefined) continue;
      if (out[k] != null) continue;
      out[k] = v;
    }
  }
  return out;
}

function specInKeys(spec: EntitySpec, keys: Set<string>) {
  if (keys.has(spec.key)) return true;
  return Boolean(
    spec.children?.some((c) => c.collectionKey && keys.has(c.collectionKey))
  );
}

// ------------------------------------------- deleted projects stay in SQL
//
// A deleted project cannot be opened again, yet its whole schedule stayed in
// every worker's RAM: on the live data 52,018 of 57,389 task rows, 79,000 of
// 88,000 links and 84,000 of 94,000 assignments (1.48.0). These collections
// now load without them; the rows stay in Postgres, untouched.

/** Loaded without the rows of deleted projects (their own project_id). */
export const DELETED_PROJECT_ROWS_OUT = new Set([
  "tasks",
  "task_recurrences",
  "task_segments",
  "schedule_baselines",
  "schedule_calendars",
  "schedule_resources",
  "schedule_resource_rates",
  "schedule_assignments",
  "schedule_assignment_days",
  "schedule_import_batches",
]);

/**
 * SQL that is true for a row of `spec` (table alias `alias`) that stays out
 * of RAM, or null when every row loads. Task children (status events,
 * comments, links…) follow their task, exactly as pruneOrphanTaskChildren
 * would drop them; their child tables follow the parent row.
 */
export function rowOutOfRamSql(spec: EntitySpec, alias: string): string | null {
  if (TASK_CHILD_KEYS.has(spec.key) && "task_id" in spec.columns) {
    return `EXISTS (SELECT 1 FROM tasks gone_t JOIN projects gone_p ON gone_p.id = gone_t.project_id WHERE gone_t.id = ${alias}.task_id AND gone_p.deleted_at IS NOT NULL)`;
  }
  if (DELETED_PROJECT_ROWS_OUT.has(spec.key) && "project_id" in spec.columns) {
    return `EXISTS (SELECT 1 FROM projects gone_p WHERE gone_p.id = ${alias}.project_id AND gone_p.deleted_at IS NOT NULL)`;
  }
  return null;
}

/**
 * Stored sort_order of each loaded row, for collections loaded with rows
 * left out. RAM positions close the gaps; recording the stored order as the
 * synced position makes the next save of the collection renumber it in SQL
 * (one batched UPDATE), so a later save of one row cannot jump it ahead of
 * rows that still carry their old numbers.
 */
const SNAPSHOT_POSITIONS = new WeakMap<Map<string, Row[]>, Map<string, number[]>>();

/** Parallel SELECT * for SQL SoT reloads without saturating the pool. */
const SNAPSHOT_QUERY_CONCURRENCY = 8;

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]!);
    }
  }
  const n = Math.min(Math.max(1, concurrency), items.length || 1);
  await Promise.all(Array.from({ length: n }, () => worker()));
  return out;
}

// ------------------------------------------------- collection generations
//
// Every committed write bumps a per-collection counter in the same
// transaction. Before a request reloads SQL SoT from Postgres it reads the
// counters (one tiny query) and reloads only collections that another worker
// changed — instead of SELECT * on every SoT table for every save.

function specsForKeys(keys: Set<string>) {
  return ENTITY_SPECS.filter((spec) => specInKeys(spec, keys));
}

function specCollectionKeys(spec: EntitySpec): string[] {
  return [
    spec.key,
    ...(spec.children ?? [])
      .map((c) => c.collectionKey)
      .filter((k): k is string => Boolean(k)),
  ];
}

async function readGenerations(db: Queryable, specKeys: string[]) {
  const out = new Map<string, number>();
  if (!specKeys.length) return out;
  const res = await db.query<{ key: string; gen: string | number }>(
    "SELECT key, gen FROM collection_generations WHERE key = ANY($1)",
    [specKeys]
  );
  for (const r of res.rows) out.set(r.key, Number(r.gen));
  return out;
}

async function bumpGenerations(tx: Queryable, keys: string[]) {
  const out = new Map<string, number>();
  const sorted = [...new Set(keys)].sort();
  if (!sorted.length) return out;
  // One statement; keys in a fixed order so two commits never wait on each
  // other in opposite orders.
  const res = await tx.query<{ key: string; gen: string | number }>(
    `INSERT INTO collection_generations (key, gen)
     SELECT k, 1 FROM unnest($1::text[]) AS k ORDER BY k
     ON CONFLICT (key) DO UPDATE SET gen = collection_generations.gen + 1
     RETURNING key, gen`,
    [sorted]
  );
  for (const r of res.rows) out.set(r.key, Number(r.gen));
  return out;
}

/**
 * Counts what was put into RAM per generation key: this worker's own saves
 * and applied reloads. A reload reads for a while; if the count moved
 * meanwhile, its rows may be older than what RAM holds now, so it is dropped
 * and read again (1.57.1). `key*` counts reloads of a whole collection.
 */
function noteRamChange(key: string) {
  const { ramChanges } = syncState();
  ramChanges.set(key, (ramChanges.get(key) ?? 0) + 1);
}

function ramChangeMark(keys: readonly string[]) {
  const { ramChanges } = syncState();
  return keys.map((k) => ramChanges.get(k) ?? 0).join(",");
}

/**
 * After our own commit: if nobody else wrote since our load (gen moved by
 * exactly one), RAM still equals Postgres. Otherwise forget the gen so the
 * next request reloads that collection.
 */
function noteOwnWrite(bumped: Map<string, number>) {
  const st = syncState();
  for (const [key, gen] of bumped) {
    noteRamChange(key);
    const at = key.indexOf("@");
    if (at >= 0) {
      const held = st.loadedProjectGen.get(key.slice(0, at));
      if (!held) continue;
      const project = key.slice(at + 1);
      // Someone else wrote this project too: forget it, so the next check
      // reloads it.
      if (held.get(project) === gen - 1 || (gen === 1 && !held.has(project))) {
        held.set(project, gen);
      } else held.delete(project);
      continue;
    }
    if (st.loadedGen.get(key) === gen - 1) st.loadedGen.set(key, gen);
    else st.loadedGen.delete(key);
  }
}

function specHydrated(spec: EntitySpec) {
  const g = persistGlobal();
  return specCollectionKeys(spec).every((k) => !g.sotEvicted.has(k));
}

// ------------------------------------------------ per-project generations
//
// Every save bumped one counter per collection, so after a task save in any
// project every other worker reloaded the whole tasks collection: every
// project's rows (1.48.0). These collections now also bump `key@projectId`
// in the same transaction; a worker that holds the collection reloads only
// the projects whose counters moved, and keeps the rest of its rows.

/** Collections that keep a generation per project as well. */
export const PROJECT_GENERATION_KEYS = new Set([
  ...DELETED_PROJECT_ROWS_OUT,
  "task_date_changes",
  "task_status_events",
  "task_status_updates",
  "task_risk_episodes",
]);

/** Past this many changed projects a worker reloads the whole collection. */
const PARTIAL_RELOAD_MAX_PROJECTS = 12;

export function projectScoped(spec: EntitySpec) {
  return (
    PROJECT_GENERATION_KEYS.has(spec.key) &&
    spec.container === "array" &&
    "project_id" in spec.columns
  );
}

/** `tasks@<project id>`; `tasks@` for rows without a project. */
export function projectGenerationKey(specKey: string, projectId: unknown) {
  return `${specKey}@${projectId == null ? "" : String(projectId)}`;
}

/** The generation keys a set of writes bumps: collections and their projects. */
function generationKeys(ops: readonly Op[]): string[] {
  const keys = new Set<string>();
  for (const op of ops) {
    keys.add(op.spec.key);
    if (!projectScoped(op.spec)) continue;
    // A row that moved to another project changes both.
    const rows =
      op.kind === "delete" ? [op.before] : op.kind === "move" ? [op.row] : [op.row, op.before];
    for (const row of rows) {
      if (row) keys.add(projectGenerationKey(op.spec.key, row.project_id));
    }
  }
  return [...keys];
}

type ProjectGenerations = { gen: number; projects: Map<string, number> };

/**
 * Collection and per-project generations of these collections, read in one
 * statement so the two agree.
 */
async function readProjectGenerations(db: Queryable, specKeys: string[]) {
  const out = new Map<string, ProjectGenerations>();
  for (const key of specKeys) out.set(key, { gen: 0, projects: new Map() });
  if (!specKeys.length) return out;
  const res = await db.query<{ key: string; gen: string | number }>(
    `SELECT key, gen FROM collection_generations
     WHERE key = ANY($1::text[])
        OR (strpos(key, '@') > 0 AND split_part(key, '@', 1) = ANY($1::text[]))`,
    [specKeys]
  );
  for (const r of res.rows) {
    const at = r.key.indexOf("@");
    if (at < 0) {
      const entry = out.get(r.key);
      if (entry) entry.gen = Number(r.gen);
    } else {
      out.get(r.key.slice(0, at))?.projects.set(r.key.slice(at + 1), Number(r.gen));
    }
  }
  return out;
}

/**
 * Projects of a held collection whose rows changed since this worker loaded
 * them (none when only the count of the whole collection is behind, as after
 * a save here that raced a reload), or null when only a full reload will do:
 * nothing per project to go on, rows without a project changed, or too many
 * projects changed.
 */
function changedProjects(spec: EntitySpec, pg: ProjectGenerations | undefined) {
  const held = syncState().loadedProjectGen.get(spec.key);
  if (!held || !pg || !specHydrated(spec)) return null;
  if (persistGlobal().containers.get(spec.key)?.kind !== "array") return null;
  const changed: string[] = [];
  for (const [project, gen] of pg.projects) {
    if (held.get(project) === gen) continue;
    if (project === "") return null;
    changed.push(project);
  }
  if (changed.length > PARTIAL_RELOAD_MAX_PROJECTS) return null;
  return changed;
}

/**
 * Replace one collection's rows of these projects with Postgres's, in place.
 * Other projects' rows stay the same objects. The reloaded rows take their
 * place in SQL order (sort_order, id), merged with the kept rows by their
 * saved positions, as a full reload would order them.
 */
async function reloadProjects(
  db: Db,
  spec: EntitySpec,
  projectIds: string[]
): Promise<boolean> {
  const st = syncState();
  const g = persistGlobal();
  if (g.containers.get(spec.key)?.kind !== "array") return false;
  const out = rowOutOfRamSql(spec, "r");
  // An own save elsewhere in the collection is fine: only these rows are replaced.
  const marked = [`${spec.key}*`, ...projectIds.map((id) => projectGenerationKey(spec.key, id))];
  const before = ramChangeMark(marked);
  const where = `r.project_id = ANY($1::text[])${out ? ` AND NOT ${out}` : ""}`;
  const [parents, ...kids] = await Promise.all([
    db.query<Row>(
      `SELECT r.* FROM ${q(spec.table)} AS r WHERE ${where} ORDER BY r.sort_order, r.${q(spec.pk)}`,
      [projectIds]
    ),
    ...(spec.children ?? []).map((child) =>
      db.query<Row>(
        `SELECT c.* FROM ${q(child.table)} AS c WHERE c.${q(child.parentColumn)} IN (SELECT r.${q(spec.pk)} FROM ${q(spec.table)} AS r WHERE ${where}) ORDER BY c.${q(child.parentColumn)}, c.position`,
        [projectIds]
      )
    ),
  ]);
  // An edit made, or newer rows put in, while these loaded win.
  if (ramChangeMark(marked) !== before) return false;
  const container = g.containers.get(spec.key);
  if (container?.kind !== "array") return false;
  if (specCollectionKeys(spec).some((k) => g.touched.has(k))) return false;
  const childRows = new Map(
    (spec.children ?? []).map((child, i) => [child.table, kids[i]!.rows])
  );
  const built = buildSpecRows(spec, parents.rows, (t) => childRows.get(t) ?? [], stringPool());
  const positions = built.positions ?? built.rows.map((_, i) => i);
  const projects = new Set(projectIds);
  const incoming = new Set(built.rows.map((r) => String(r[spec.pk])));
  const synced = st.synced.get(spec.key) ?? new Map<string, Synced>();
  const replaced = new Set<string>();
  const merged: { row: Row; pos: number; id: string }[] = [];
  container.value.forEach((row, i) => {
    const id = String(row[spec.pk]);
    if (incoming.has(id) || projects.has(String(row.project_id ?? ""))) {
      replaced.add(id);
      return;
    }
    merged.push({ row, pos: synced.get(id)?.pos ?? i, id });
  });
  built.rows.forEach((row, i) => {
    merged.push({ row, pos: positions[i]!, id: String(row[spec.pk]) });
  });
  merged.sort((a, b) => a.pos - b.pos || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  container.value.length = 0;
  for (const m of merged) container.value.push(m.row);
  for (const id of replaced) if (!incoming.has(id)) synced.delete(id);
  built.rows.forEach((row, i) => {
    synced.set(String(row[spec.pk]), {
      json: keepJson(JSON.stringify(row)),
      pos: positions[i]!,
    });
  });
  st.synced.set(spec.key, synced);
  // Promoted children (links, checklist items) of the replaced rows.
  const parentIds = new Set([...replaced, ...incoming]);
  for (const [key, rows] of built.promoted) {
    const child = spec.children!.find((c) => c.collectionKey === key)!;
    const c = g.containers.get(key);
    const list = c?.kind === "array" ? c.value : g.snapshot?.get(key);
    if (!list) continue;
    const kept = list.filter((r) => !parentIds.has(String(r[child.parentColumn])));
    list.length = 0;
    for (const r of kept) list.push(r);
    for (const r of rows) list.push(r);
  }
  for (const id of projectIds) noteRamChange(projectGenerationKey(spec.key, id));
  noteRamChange(spec.key);
  return true;
}

/** Tries to bring a collection up to date while this worker keeps changing it. */
const RELOAD_ATTEMPTS = 6;

/**
 * Bring the requested collections up to date with Postgres: reload those
 * whose generation changed (or that this worker evicted), and of a collection
 * with per-project generations only the projects that changed. Returns the
 * number of specs reloaded.
 *
 * Unsaved edits here are never replaced by the SQL copy. A concurrent
 * request's reload used to wipe a just-created import project + tasks before
 * its flush; only the calendar / baseline / batch rows were then written and
 * quarantined as FK orphans. Until 1.57.1 such a collection was left as it
 * was, so a sign-out or a new file on another worker could stay unseen; now
 * the edits are written first. `flush: false` leaves them to whoever is
 * making them.
 */
async function reloadChanged(
  db: Db,
  keys: Set<string>,
  opts?: { flush?: boolean }
): Promise<number> {
  const reloaded = new Set<string>();
  let wanted = specsForKeys(keys);
  for (let attempt = 0; wanted.length && attempt < RELOAD_ATTEMPTS; attempt++) {
    const { done, retry, unsaved } = await reloadOnce(db, wanted);
    for (const spec of done) reloaded.add(spec.key);
    if (unsaved.length && opts?.flush !== false && attempt < 2) {
      // Not this caller's edits: a refused write is reported to their maker.
      await flushPersistence(null, { live: pendingLiveUserWrite(), strict: false });
      wanted = [...retry, ...unsaved];
    } else {
      wanted = retry;
    }
  }
  return reloaded.size;
}

/**
 * Edits here that no save has read yet. A bare kick() does not say which
 * collection it changed, so until a save has gone over everything it may be
 * any of them. Rows that save could not write are marked by collection.
 */
function specUnsaved(spec: EntitySpec) {
  if (!specHydrated(spec)) return false;
  const st = syncState();
  if (st.kicksSaved !== st.diffAllSeq) return true;
  const { touched } = persistGlobal();
  return specCollectionKeys(spec).some((k) => touched.has(k));
}

/** One pass: what it reloaded, what changed here meanwhile, what has unsaved edits. */
async function reloadOnce(db: Db, specs: EntitySpec[]) {
  const st = syncState();
  const done: EntitySpec[] = [];
  const retry: EntitySpec[] = [];
  const unsaved: EntitySpec[] = [];
  const result = { done, retry, unsaved };
  const marks = new Map(specs.map((s) => [s.key, ramChangeMark([s.key])]));
  const gens = await readGenerations(
    db,
    specs.map((s) => s.key)
  );
  const behind = specs.filter(
    (spec) =>
      !specHydrated(spec) ||
      !st.loadedGen.has(spec.key) ||
      st.loadedGen.get(spec.key) !== (gens.get(spec.key) ?? 0)
  );
  const stale: EntitySpec[] = [];
  for (const spec of behind) (specUnsaved(spec) ? unsaved : stale).push(spec);
  if (!stale.length) return result;
  const scoped = stale.filter(projectScoped);
  const projectGens = scoped.length
    ? await readProjectGenerations(db, scoped.map((spec) => spec.key))
    : new Map<string, ProjectGenerations>();
  const partial = new Map<EntitySpec, string[]>();
  for (const spec of scoped) {
    const changed = changedProjects(spec, projectGens.get(spec.key));
    if (changed) partial.set(spec, changed);
  }
  const full = stale.filter((spec) => !partial.has(spec));
  if (full.length) {
    const reloadKeys = new Set(full.flatMap((spec) => specCollectionKeys(spec)));
    const snapshot = await loadSnapshot(db, reloadKeys);
    // Everything from here to the generations is one synchronous step.
    for (const spec of full) {
      const target = specUnsaved(spec)
        ? unsaved
        : ramChangeMark([spec.key]) !== marks.get(spec.key)
          ? retry
          : done;
      target.push(spec);
      if (target === done) continue;
      for (const key of specCollectionKeys(spec)) {
        reloadKeys.delete(key);
        snapshot.delete(key);
      }
    }
    if (reloadKeys.size) applyLoadedSnapshot(snapshot, reloadKeys);
    for (const spec of done) {
      noteRamChange(spec.key);
      noteRamChange(`${spec.key}*`);
      const pg = projectGens.get(spec.key);
      st.loadedGen.set(spec.key, pg ? pg.gen : (gens.get(spec.key) ?? 0));
      if (pg) st.loadedProjectGen.set(spec.key, new Map(pg.projects));
    }
  }
  for (const [spec, projects] of partial) {
    if (projects.length && !(await reloadProjects(db, spec, projects))) {
      (specUnsaved(spec) ? unsaved : retry).push(spec);
      continue;
    }
    const pg = projectGens.get(spec.key)!;
    st.loadedGen.set(spec.key, pg.gen);
    const held = st.loadedProjectGen.get(spec.key);
    for (const project of projects) held?.set(project, pg.projects.get(project) ?? 0);
    done.push(spec);
  }
  return result;
}

/**
 * Share one run between callers, but only a run that starts after they ask:
 * whoever asks while one is under way gets the next one. A run already under
 * way may have read before the save the caller is looking for.
 */
export function shareNextRun<T>(run: () => Promise<T>): () => Promise<T> {
  let current: Promise<unknown> | null = null;
  let next: Promise<T> | null = null;
  const start = (): Promise<T> => {
    const mine = run();
    const settled = mine.then(
      () => {},
      () => {}
    );
    current = settled;
    void settled.then(() => {
      if (current === settled) current = null;
    });
    return mine;
  };
  return () => {
    if (next) return next;
    if (!current) return start();
    next = current.then(() => {
      next = null;
      return start();
    });
    return next;
  };
}

/**
 * Bring every collection this worker holds in RAM up to date with other
 * workers' commits: one small query on collection_generations, then reload
 * only what changed. Non-SoT collections (contracts, directory, settings…)
 * were previously loaded once at boot and never refreshed on other workers.
 *
 * Every signed-in request asks once (readSession). Until 1.57.1 the query was
 * skipped for 300 ms after the last one and most API routes never made it.
 */
export const refreshStaleCollections = shareNextRun(async (): Promise<number> => {
  const db = syncState().db;
  if (!db || db.kind !== "pg") return 0;
  const held = new Set<string>();
  for (const spec of ENTITY_SPECS) {
    if (!specHydrated(spec)) continue;
    // A missing loadedGen (concurrent write raced ours) means "stale":
    // reloadChanged reloads it and records the current generation.
    for (const k of specCollectionKeys(spec)) held.add(k);
  }
  if (!held.size) return 0;
  try {
    return await reloadChanged(db, held);
  } catch (err) {
    console.warn("[persistence] stale check failed:", (err as Error).message);
    return 0;
  }
});

/**
 * RAM rows of one spec from its SQL rows: parent rows with their children
 * attached, the promoted child collections' rows, and (for collections that
 * leave rows out) each parent row's stored sort_order.
 */
function buildSpecRows(
  spec: EntitySpec,
  parents: Row[],
  childRows: (table: string) => Row[],
  intern: Intern
): { rows: Row[]; promoted: [string, Row[]][]; positions: number[] | null } {
  const positions = rowOutOfRamSql(spec, "r")
    ? parents.map((p, i) => {
        const n = Number(p.sort_order);
        return Number.isFinite(n) ? n : i;
      })
    : null;
  const children = new Map<string, Map<string, Row[]>>();
  for (const child of spec.children ?? []) {
    const byParent = new Map<string, Row[]>();
    for (const r of childRows(child.table)) {
      const key = String(r[child.parentColumn]);
      const list = byParent.get(key) ?? [];
      list.push(r);
      byParent.set(key, list);
    }
    children.set(child.table, byParent);
  }
  const rows = parents.map((p) => assembleRow(spec, p, children, intern));
  const promoted: [string, Row[]][] = [];
  for (const child of spec.children ?? []) {
    if (!child.collectionKey) continue;
    const byParent = children.get(child.table) ?? new Map<string, Row[]>();
    const list: Row[] = [];
    for (const [parentId, kids] of byParent) {
      for (const c of kids) {
        if (child.kind === "scalar") {
          list.push({
            [child.parentColumn]: intern(parentId),
            [child.valueColumn]: intern(c[child.valueColumn]),
          });
        } else if (child.kind === "kv") {
          list.push({
            [child.parentColumn]: intern(parentId),
            [child.keyColumn]: intern(c[child.keyColumn]),
            [child.valueColumn]: intern(c[child.valueColumn] ?? ""),
          });
        } else {
          const o: Row = { [child.parentColumn]: intern(parentId) };
          for (const col of Object.keys(child.columns)) o[col] = intern(c[col] ?? null);
          if (c.extra && typeof c.extra === "object") Object.assign(o, c.extra);
          list.push(o);
        }
      }
    }
    promoted.push([child.collectionKey, list]);
  }
  return { rows, promoted, positions };
}

async function loadSnapshot(db: Db, only?: Set<string>) {
  const snapshot = new Map<string, Row[]>();
  const specs = ENTITY_SPECS.filter((spec) => !only || specInKeys(spec, only));
  type Job = { key: string; sql: string };
  const jobs: Job[] = [];
  const positions = new Map<string, number[]>();
  for (const spec of specs) {
    const out = rowOutOfRamSql(spec, "r");
    jobs.push({
      key: `p:${spec.table}`,
      sql: out
        ? `SELECT * FROM ${q(spec.table)} AS r WHERE NOT ${out} ORDER BY sort_order, ${q(spec.pk)}`
        : `SELECT * FROM ${q(spec.table)} ORDER BY sort_order, ${q(spec.pk)}`,
    });
    for (const child of spec.children ?? []) {
      jobs.push({
        key: `c:${child.table}`,
        sql: out
          ? `SELECT c.* FROM ${q(child.table)} AS c WHERE NOT EXISTS (SELECT 1 FROM ${q(spec.table)} AS r WHERE r.${q(spec.pk)} = c.${q(child.parentColumn)} AND ${out}) ORDER BY c.${q(child.parentColumn)}, c.position`
          : `SELECT * FROM ${q(child.table)} ORDER BY ${q(child.parentColumn)}, position`,
      });
    }
  }
  const rowsByKey = new Map<string, Row[]>();
  await mapPool(jobs, SNAPSHOT_QUERY_CONCURRENCY, async (job) => {
    const res = await db.query<Row>(job.sql);
    rowsByKey.set(job.key, res.rows);
    return undefined;
  });
  const intern = stringPool();
  for (const spec of specs) {
    const built = buildSpecRows(
      spec,
      rowsByKey.get(`p:${spec.table}`) ?? [],
      (table) => rowsByKey.get(`c:${table}`) ?? [],
      intern
    );
    snapshot.set(spec.key, built.rows);
    for (const [key, rows] of built.promoted) snapshot.set(key, rows);
    if (built.positions) positions.set(spec.key, built.positions);
  }
  if (positions.size) SNAPSHOT_POSITIONS.set(snapshot, positions);
  return snapshot;
}

function siblingField(child: ChildSpec, parentId: string): unknown {
  const c = persistGlobal().containers.get(child.collectionKey!);
  const rows =
    c?.kind === "array"
      ? c.value.filter((r) => String(r[child.parentColumn]) === parentId)
      : [];
  if (child.kind === "scalar") return rows.map((r) => r[child.valueColumn]);
  if (child.kind === "kv") {
    return Object.fromEntries(
      rows.map((r) => [String(r[child.keyColumn]), r[child.valueColumn] ?? ""])
    );
  }
  return rows.map((r) => {
    const o: Row = { ...r };
    delete o[child.parentColumn];
    return o;
  });
}

// ---------------------------------------------------------------- diff state

/**
 * A row's last saved JSON: the text, or its UTF-8 bytes when it has a
 * character past U+00FF (1.48.0). V8 stores such a string at two bytes per
 * character, and one en dash in a task's name is enough. Once rows were
 * compact these copies were most of a worker's heap (179 MiB for 41,000
 * tasks); as bytes they take about half, outside the JS heap.
 */
type SavedJson = string | Buffer;

type Synced = { json: SavedJson; pos: number };

const WIDE_CHAR = /[^\u0000-\u00ff]/;

function keepJson(json: string): SavedJson {
  if (!WIDE_CHAR.test(json)) return json;
  // Unpooled, so a kept copy never holds a shared 8 KB pool slab alive.
  const bytes = Buffer.allocUnsafeSlow(Buffer.byteLength(json, "utf8"));
  bytes.write(json, "utf8");
  return bytes;
}

function sameJson(saved: SavedJson, json: string): boolean {
  if (typeof saved === "string") return saved === json;
  return (
    saved.length === Buffer.byteLength(json, "utf8") &&
    saved.equals(Buffer.from(json, "utf8"))
  );
}

function jsonText(saved: SavedJson): string {
  return typeof saved === "string" ? saved : saved.toString("utf8");
}

export type FlushPersistenceOpts = {
  /**
   * When false, write SQL but do not LISTEN/NOTIFY. Persist ticks, boot, and
   * request `after()` use this so idle diffs never look like a user save.
   * Default true: explicit action flushes notify other sessions.
   */
  live?: boolean;
  /**
   * Throw NotSavedError when a change could not be written. Default: on for
   * user saves, off for background flushes (`live: false`).
   */
  strict?: boolean;
  /** Compare every loaded collection, marked or not (shutdown). */
  all?: boolean;
};

type SyncState = {
  db: Db | null;
  /** Last DB-confirmed version of each record per collection key. */
  synced: Map<string, Map<string, Synced>>;
  running: Promise<void> | null;
  again: boolean;
  inFlight: number;
  /** Open live streams: not requests at work, but someone is looking (1.57.1). */
  streams: number;
  dirtySince: number | null;
  failures: Map<string, string>;
  timer: NodeJS.Timeout | null;
  lastOkAt: number | null;
  lastErrorAt: number | null;
  /** Last ensure/request activity — idle workers drop heavy SQL SoT after this. */
  lastActiveAt: number;
  /** OR-ed across chained flushes so a user save still notifies if a tick is in flight. */
  publishLive: boolean;
  /** kick() without touch() — persist the whole RAM diff once, not on idle ticks. */
  diffAll: boolean;
  /** Counts bare kicks, so a kick during a write survives that write. */
  diffAllSeq: number;
  /** The bare kicks (diffAllSeq) that a finished save has covered. */
  kicksSaved: number;
  /** The row JSON behind each entry in `failures`: tells a new loss from an old one. */
  failedJson: Map<string, string>;
  /**
   * collection_generations value (per entity spec key) this worker's RAM
   * matches. A reload is skipped when Postgres still has the same value.
   */
  loadedGen: Map<string, number>;
  /**
   * Per-project generations this worker's RAM matches, for collections in
   * PROJECT_GENERATION_KEYS: spec key → project id ("" = rows with none) →
   * generation. Missing for a collection: its next reload is a full one.
   */
  loadedProjectGen: Map<string, Map<string, number>>;
  /** Changes to RAM per generation key, see noteRamChange. */
  ramChanges: Map<string, number>;
};

const SYNC_KEY = Symbol.for("pm-tu.persistence.sync");

function syncState(): SyncState {
  const g = globalThis as typeof globalThis & { [SYNC_KEY]?: SyncState };
  if (!g[SYNC_KEY]) {
    g[SYNC_KEY] = {
      db: null,
      synced: new Map(),
      running: null,
      again: false,
      inFlight: 0,
      streams: 0,
      dirtySince: null,
      failures: new Map(),
      timer: null,
      lastOkAt: null,
      lastErrorAt: null,
      lastActiveAt: 0,
      publishLive: false,
      diffAll: false,
      diffAllSeq: 0,
      kicksSaved: 0,
      failedJson: new Map(),
      loadedGen: new Map(),
      loadedProjectGen: new Map(),
      ramChanges: new Map(),
    };
  }
  if (!g[SYNC_KEY]!.loadedGen) g[SYNC_KEY]!.loadedGen = new Map();
  if (!g[SYNC_KEY]!.loadedProjectGen) g[SYNC_KEY]!.loadedProjectGen = new Map();
  if (!g[SYNC_KEY]!.ramChanges) g[SYNC_KEY]!.ramChanges = new Map();
  return g[SYNC_KEY]!;
}

/** Persist ticks pass `{ live: false }`; user-save flushes keep the default. */
export function liveFlushShouldPublish(opts?: FlushPersistenceOpts) {
  return opts?.live !== false;
}

/** True when a user mutation, audit row, or failed flush still needs SQL. */
export function hasPendingPersistence() {
  const st = syncState();
  const g = persistGlobal();
  return Boolean(st.dirtySince) || g.touched.size > 0 || g.pendingAudit.length > 0;
}

function collectionNeedsLiveNotify(key: string) {
  if (key === "user_sessions") return false;
  return Boolean(topicFromCollection(key));
}

/**
 * Request `after()` notifies other sessions only for real module writes
 * (schedule/procurement/field/budget/project). Session last-seen ticks stay quiet.
 */
export function pendingLiveUserWrite() {
  const g = persistGlobal();
  for (const key of g.touched) {
    if (collectionNeedsLiveNotify(key)) return true;
  }
  return false;
}

/** Persist ticks that happen to flush a user-touched schedule/task row still NOTIFY. */
export function liveOpsShouldNotify(
  ops: { spec: { key: string } }[],
  publishLive: boolean
) {
  if (publishLive) return ops.length > 0;
  return ops.some((op) => collectionNeedsLiveNotify(op.spec.key));
}

function syncedBefore(old: Synced): Row {
  return JSON.parse(jsonText(old.json)) as Row;
}

function entriesOf(
  c: PersistedContainer,
  spec: EntitySpec
): [string, Row, number][] {
  const rows =
    c.kind === "array"
      ? c.value
      : c.kind === "map"
        ? Array.from(c.value.values())
        : [{ ...c.value, [spec.pk]: "default" }];
  const out: [string, Row, number][] = [];
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const id = row?.[spec.pk];
    if (id === undefined || id === null) return;
    const key = String(id);
    if (seen.has(key)) return;
    seen.add(key);
    out.push([key, row, i]);
  });
  return out;
}

function containerIds(key: string): Set<string> {
  const spec = SPEC_BY_KEY.get(key);
  const c = persistGlobal().containers.get(key);
  if (!spec || !c) return new Set();
  return new Set(entriesOf(c, spec).map(([id]) => id));
}

/** Remove a row from a persisted container (array/map). No-op if missing. */
function dropContainerRow(key: string, id: string): boolean {
  const spec = SPEC_BY_KEY.get(key);
  const c = persistGlobal().containers.get(key);
  if (!spec || !c) return false;
  if (c.kind === "array") {
    const idx = c.value.findIndex((r) => String(r?.[spec.pk]) === id);
    if (idx < 0) return false;
    c.value.splice(idx, 1);
    return true;
  }
  if (c.kind === "map") {
    if (!c.value.has(id)) return false;
    c.value.delete(id);
    return true;
  }
  return false;
}

/**
 * Drop RAM child rows whose task_id is not in the live tasks container.
 * Returns how many rows were removed. When tasks are SQL-evicted, returns -1
 * (caller must not flush task children — parents are not in RAM to validate).
 */
export function pruneOrphanTaskChildren(): number {
  const g = persistGlobal();
  if (g.sotEvicted.has("tasks") || !shouldDiffCollection("tasks")) return -1;
  const taskIds = containerIds("tasks");
  let dropped = 0;
  for (const key of TASK_CHILD_KEYS) {
    const spec = SPEC_BY_KEY.get(key);
    const c = g.containers.get(key);
    if (!spec || !c || c.kind !== "array") continue;
    const before = c.value.length;
    // Keep rows with no task_id (should not happen) out of this sweep.
    const kept = c.value.filter((row) => {
      const tid = row.task_id;
      if (tid === undefined || tid === null || tid === "") return true;
      return taskIds.has(String(tid));
    });
    if (kept.length === before) continue;
    c.value.splice(0, c.value.length, ...kept);
    const removed = before - kept.length;
    dropped += removed;
    // Drop synced entries for removed ids so we do not emit SQL deletes for
    // rows that never landed (or were already cascade-removed with the task).
    const synced = syncState().synced.get(key);
    if (synced) {
      const keepIds = new Set(kept.map((r) => String(r[spec.pk])));
      for (const id of [...synced.keys()]) {
        if (!keepIds.has(id)) synced.delete(id);
      }
    }
    for (const failKey of [...syncState().failures.keys()]) {
      if (failKey.startsWith(`${key}:`)) syncState().failures.delete(failKey);
    }
  }
  if (dropped > 0) {
    console.warn(
      `[persistence] pruned ${dropped} orphan task-child row(s) (missing parent task in RAM)`
    );
  }
  return dropped;
}

/**
 * FK poison pill: drop the upsert from RAM and clear failure tracking so the
 * 750ms flush timer does not retry forever.
 */
function quarantineFkPoison(op: Op, msg: string): boolean {
  if (op.kind !== "upsert") return false;
  if (!FK_POISON_RE.test(msg)) return false;
  dropContainerRow(op.spec.key, op.id);
  const st = syncState();
  const map = st.synced.get(op.spec.key);
  map?.delete(op.id);
  clearFailure(st, op);
  console.warn(
    `[persistence] quarantined FK poison ${op.spec.key}:${op.id} — ${msg}`
  );
  return true;
}

function changedFields(before: Row, after: Row) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: string[] = [];
  for (const k of keys) {
    if (
      JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)
    ) {
      out.push(k);
    }
  }
  return out;
}

function redact(spec: EntitySpec, row: Row | null): Row | null {
  if (!row) return null;
  if (!spec.redact?.length) return row;
  const out = { ...row };
  for (const f of spec.redact) if (out[f] != null) out[f] = "[redacted]";
  return out;
}

function pick(row: Row, fields: string[]) {
  return Object.fromEntries(fields.map((f) => [f, row[f] ?? null]));
}

// ---------------------------------------------------------------- writes

/**
 * Columns an UPDATE writes. A changed row writes only what changed, so two
 * workers saving different fields of one record both keep their edit; a new
 * row (`fields` null) writes everything.
 */
function updateColumns(spec: EntitySpec, fields: string[] | null): string[] {
  const cols = Object.keys(spec.columns).filter((c) => c !== spec.pk);
  if (!fields) return [...cols, "sort_order", "extra"];
  const known = knownFields(spec);
  return [
    ...cols.filter((c) => fields.includes(c)),
    "sort_order",
    ...(fields.some((f) => !known.has(f)) ? ["extra"] : []),
  ];
}

async function upsertRow(
  tx: Queryable,
  spec: EntitySpec,
  row: Row,
  pos: number,
  fields: string[] | null
) {
  const cols = Object.keys(spec.columns);
  const known = knownFields(spec);
  const values = cols.map((c) => encode(spec.columns[c]!, row[c]));
  values.push(pos, extraOf(row, known));
  const allCols = [...cols, "sort_order", "extra"];
  const placeholders = allCols.map((_, i) => `$${i + 1}`);
  const updates = updateColumns(spec, fields).map(
    (c) => `${q(c)} = EXCLUDED.${q(c)}`
  );
  await tx.query(
    `INSERT INTO ${q(spec.table)} (${allCols.map(q).join(", ")}) VALUES (${placeholders.join(", ")}) ON CONFLICT (${q(spec.pk)}) DO UPDATE SET ${updates.join(", ")}`,
    values
  );
  const id = String(row[spec.pk]);
  for (const child of spec.children ?? []) {
    if (fields && !fields.includes(child.field)) continue;
    await tx.query(
      `DELETE FROM ${q(child.table)} WHERE ${q(child.parentColumn)} = $1`,
      [id]
    );
    const raw =
      child.collectionKey &&
      persistGlobal().containers.get(child.collectionKey)?.kind === "array"
        ? siblingField(child, id)
        : row[child.field];
    if (child.kind === "kv") {
      const entries = Object.entries((raw as Row) ?? {});
      for (const [i, [k, v]] of entries.entries()) {
        await tx.query(
          `INSERT INTO ${q(child.table)} (${q(child.parentColumn)}, position, ${q(child.keyColumn)}, ${q(child.valueColumn)}) VALUES ($1, $2, $3, $4)`,
          [id, i, k, encode("text", v)]
        );
      }
      continue;
    }
    const list = Array.isArray(raw) ? raw : [];
    for (const [i, item] of list.entries()) {
      if (child.kind === "scalar") {
        await tx.query(
          `INSERT INTO ${q(child.table)} (${q(child.parentColumn)}, position, ${q(child.valueColumn)}) VALUES ($1, $2, $3)`,
          [id, i, encode(child.valueType, item)]
        );
      } else {
        const ccols = Object.keys(child.columns);
        const obj = (item ?? {}) as Row;
        const vals = [
          id,
          i,
          ...ccols.map((c) => encode(child.columns[c]!, obj[c])),
          extraOf(obj, new Set(ccols)),
        ];
        await tx.query(
          `INSERT INTO ${q(child.table)} (${q(child.parentColumn)}, position, ${ccols.map(q).join(", ")}, extra) VALUES (${vals.map((_, n) => `$${n + 1}`).join(", ")})`,
          vals
        );
      }
    }
  }
}

async function deleteRow(tx: Queryable, spec: EntitySpec, id: string) {
  for (const child of spec.children ?? []) {
    await tx.query(
      `DELETE FROM ${q(child.table)} WHERE ${q(child.parentColumn)} = $1`,
      [id]
    );
  }
  await tx.query(`DELETE FROM ${q(spec.table)} WHERE ${q(spec.pk)} = $1`, [id]);
}

type Op =
  | {
      kind: "upsert";
      spec: EntitySpec;
      id: string;
      row: Row;
      json: string;
      pos: number;
      fields: string[] | null;
      before: Row | null;
    }
  | {
      kind: "move";
      spec: EntitySpec;
      id: string;
      pos: number;
      json: string;
      row: Row;
    }
  | { kind: "delete"; spec: EntitySpec; id: string; before: Row };

async function applyOp(tx: Queryable, op: Op) {
  if (op.kind === "upsert")
    await upsertRow(tx, op.spec, op.row, op.pos, op.fields);
  else if (op.kind === "move")
    await tx.query(
      `UPDATE ${q(op.spec.table)} SET sort_order = $1 WHERE ${q(op.spec.pk)} = $2`,
      [op.pos, op.id]
    );
  else await deleteRow(tx, op.spec, op.id);
}

// ---------------------------------------------------------------- batched writes

/** Postgres allows 65,535 bind parameters per statement; stay well under. */
const MAX_BIND_PARAMS = 60_000;
/** Ids per `= ANY($1)` statement. */
const ID_CHUNK = 10_000;

type BatchStep = (rowsWritten: number) => void;

function pgArrayType(type: ColType | undefined) {
  return `${PG_TYPE[type ?? "text"]}[]`;
}

async function insertMany(
  tx: Queryable,
  table: string,
  cols: string[],
  rows: unknown[][],
  suffix: string,
  step: BatchStep
) {
  const per = Math.max(1, Math.floor(MAX_BIND_PARAMS / cols.length));
  for (let s = 0; s < rows.length; s += per) {
    const chunk = rows.slice(s, s + per);
    const params: unknown[] = [];
    const tuples = chunk.map((r) => {
      const ph = r.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      return `(${ph.join(", ")})`;
    });
    await tx.query(
      `INSERT INTO ${q(table)} (${cols.map(q).join(", ")}) VALUES ${tuples.join(", ")}${suffix}`,
      params
    );
    step(chunk.length);
  }
}

async function deleteWhereIn(
  tx: Queryable,
  table: string,
  column: string,
  type: ColType | undefined,
  ids: string[],
  step: BatchStep
) {
  for (let s = 0; s < ids.length; s += ID_CHUNK) {
    const chunk = ids.slice(s, s + ID_CHUNK);
    await tx.query(
      `DELETE FROM ${q(table)} WHERE ${q(column)} = ANY($1::${pgArrayType(type)})`,
      [chunk]
    );
    step(0);
  }
}

/** Parent id → sibling rows, built once per batch instead of a scan per row. */
type SiblingIndex = Map<ChildSpec, Map<string, Row[]>>;

function siblingRows(child: ChildSpec, parentId: string, index: SiblingIndex) {
  let byParent = index.get(child);
  if (!byParent) {
    byParent = new Map();
    const c = persistGlobal().containers.get(child.collectionKey!);
    if (c?.kind === "array") {
      for (const r of c.value) {
        const pid = String(r[child.parentColumn]);
        const list = byParent.get(pid);
        if (list) list.push(r);
        else byParent.set(pid, [r]);
      }
    }
    index.set(child, byParent);
  }
  return byParent.get(parentId) ?? [];
}

/** Same value siblingField / row[child.field] gives upsertRow. */
function childRaw(child: ChildSpec, row: Row, id: string, index: SiblingIndex) {
  if (
    !child.collectionKey ||
    persistGlobal().containers.get(child.collectionKey)?.kind !== "array"
  ) {
    return row[child.field];
  }
  const rows = siblingRows(child, id, index);
  if (child.kind === "scalar") return rows.map((r) => r[child.valueColumn]);
  if (child.kind === "kv") {
    return Object.fromEntries(
      rows.map((r) => [String(r[child.keyColumn]), r[child.valueColumn] ?? ""])
    );
  }
  return rows.map((r) => {
    const o: Row = { ...r };
    delete o[child.parentColumn];
    return o;
  });
}

function childInsertCols(child: ChildSpec): string[] {
  if (child.kind === "kv") {
    return [child.parentColumn, "position", child.keyColumn, child.valueColumn];
  }
  if (child.kind === "scalar") {
    return [child.parentColumn, "position", child.valueColumn];
  }
  return [child.parentColumn, "position", ...Object.keys(child.columns), "extra"];
}

/** Rows upsertRow would insert for one parent, as bind-value tuples. */
function childTuples(child: ChildSpec, id: string, raw: unknown): unknown[][] {
  if (child.kind === "kv") {
    return Object.entries((raw as Row) ?? {}).map(([k, v], i) => [
      id,
      i,
      k,
      encode("text", v),
    ]);
  }
  const list = Array.isArray(raw) ? raw : [];
  if (child.kind === "scalar") {
    return list.map((item, i) => [id, i, encode(child.valueType, item)]);
  }
  const ccols = Object.keys(child.columns);
  const ccolSet = new Set(ccols);
  return list.map((item, i) => {
    const obj = (item ?? {}) as Row;
    return [
      id,
      i,
      ...ccols.map((c) => encode(child.columns[c]!, obj[c])),
      extraOf(obj, ccolSet),
    ];
  });
}

async function upsertMany(
  tx: Queryable,
  spec: EntitySpec,
  ops: Extract<Op, { kind: "upsert" }>[],
  index: SiblingIndex,
  step: BatchStep
) {
  const cols = Object.keys(spec.columns);
  const known = knownFields(spec);
  const allCols = [...cols, "sort_order", "extra"];
  // New rows first (parents before children), then one statement per set of
  // changed columns.
  const groups = new Map<string, { cols: string[]; ops: typeof ops }>();
  for (const op of [...ops.filter((o) => !o.fields), ...ops.filter((o) => o.fields)]) {
    const set = updateColumns(spec, op.fields);
    const id = `${op.fields ? "u" : "n"}:${set.join(",")}`;
    const group = groups.get(id);
    if (group) group.ops.push(op);
    else groups.set(id, { cols: set, ops: [op] });
  }
  for (const group of groups.values()) {
    await insertMany(
      tx,
      spec.table,
      allCols,
      group.ops.map((op) => [
        ...cols.map((c) => encode(spec.columns[c]!, op.row[c])),
        op.pos,
        extraOf(op.row, known),
      ]),
      ` ON CONFLICT (${q(spec.pk)}) DO UPDATE SET ${group.cols.map((c) => `${q(c)} = EXCLUDED.${q(c)}`).join(", ")}`,
      step
    );
  }
  for (const child of spec.children ?? []) {
    const mine = ops.filter((op) => !op.fields || op.fields.includes(child.field));
    if (!mine.length) continue;
    // Replace, as upsertRow does: a "new" row may already be in SQL.
    await deleteWhereIn(
      tx,
      child.table,
      child.parentColumn,
      "text",
      mine.map((op) => op.id),
      () => {}
    );
    const tuples: unknown[][] = [];
    for (const op of mine) {
      for (const t of childTuples(child, op.id, childRaw(child, op.row, op.id, index))) {
        tuples.push(t);
      }
    }
    await insertMany(tx, child.table, childInsertCols(child), tuples, "", () => {});
  }
}

/**
 * Write ops with multi-row statements: one INSERT … ON CONFLICT per few
 * thousand rows, one DELETE … = ANY per child table, instead of several
 * round trips per row (1.27.0). Same rows and order as applyOp per op.
 * `step` runs after each statement batch; throw from it to abort.
 */
async function applyOpsBatched(
  tx: Queryable,
  ops: Op[],
  step: BatchStep = () => {}
) {
  const index: SiblingIndex = new Map();
  let i = 0;
  while (i < ops.length) {
    const first = ops[i]!;
    let j = i + 1;
    // A run of ops for one table that are all deletes or all writes.
    while (
      j < ops.length &&
      ops[j]!.spec === first.spec &&
      (ops[j]!.kind === "delete") === (first.kind === "delete")
    ) {
      j++;
    }
    const run = ops.slice(i, j);
    const spec = first.spec;
    const pkType = spec.columns[spec.pk];
    if (first.kind === "delete") {
      const ids = run.map((o) => o.id);
      for (const child of spec.children ?? []) {
        await deleteWhereIn(tx, child.table, child.parentColumn, "text", ids, () => {});
      }
      await deleteWhereIn(tx, spec.table, spec.pk, pkType, ids, () => {});
      step(run.length);
    } else {
      const upserts = run.filter(
        (o): o is Extract<Op, { kind: "upsert" }> => o.kind === "upsert"
      );
      const moves = run.filter(
        (o): o is Extract<Op, { kind: "move" }> => o.kind === "move"
      );
      if (upserts.length) await upsertMany(tx, spec, upserts, index, step);
      for (let s = 0; s < moves.length; s += ID_CHUNK) {
        const chunk = moves.slice(s, s + ID_CHUNK);
        await tx.query(
          `UPDATE ${q(spec.table)} AS t SET sort_order = v.pos FROM unnest($1::${pgArrayType(pkType)}, $2::integer[]) AS v(id, pos) WHERE t.${q(spec.pk)} = v.id`,
          [chunk.map((o) => o.id), chunk.map((o) => o.pos)]
        );
        step(chunk.length);
      }
    }
    i = j;
  }
}

// ---------------------------------------------------------------- audit rows

export type RequestActor = {
  actor_id: string | null;
  actor_name: string | null;
  actor_email: string | null;
  actor_role: string | null;
  org_id: string | null;
  ip: string | null;
  user_agent: string | null;
  session_id: string | null;
  request_id: string | null;
};

type AuditInsert = Omit<PendingAudit, "source"> & {
  id: string;
  source: PendingAudit["source"] | "change" | "system";
  module: string;
};

function moduleForEntity(entityType: string) {
  const spec = ENTITY_SPECS.find((s) => s.entityType === entityType);
  if (spec) return spec.module;
  if (entityType === "session" || entityType === "auth") return "auth";
  return entityType.split(/[._]/)[0] ?? "system";
}

/** "create" → "project.create"; already-qualified names pass through. */
function qualify(entityType: string, action: string) {
  return action.includes(".") ? action : `${entityType}.${action}`;
}

function buildAuditRows(
  ops: Op[],
  annotations: PendingAudit[],
  actor: RequestActor | null
) {
  const rows: AuditInsert[] = [];
  const pending = [...annotations];
  const now = new Date().toISOString();

  for (const op of ops) {
    if (op.kind === "move" || op.spec.noAudit || op.spec.reference) continue;
    const spec = op.spec;
    const before = op.kind === "delete" ? op.before : op.before;
    const after = op.kind === "upsert" ? op.row : null;
    let verb = op.kind === "delete" ? "delete" : before ? "update" : "create";
    const fields =
      op.kind === "upsert" && before ? changedFields(before, after!) : [];
    if (
      verb === "update" &&
      fields.includes("deleted_at") &&
      after?.deleted_at &&
      !before?.deleted_at
    ) {
      verb = "delete";
    } else if (
      verb === "update" &&
      fields.includes("deleted_at") &&
      !after?.deleted_at
    ) {
      verb = "restore";
    }
    const matchIdx = pending.findIndex(
      (a) => a.entity_id === op.id && a.source === "action"
    );
    const action = matchIdx >= 0 ? pending.splice(matchIdx, 1)[0]! : null;
    const eventIdx = pending.findIndex(
      (a) => a.entity_id === op.id && a.source === "event"
    );
    const event = eventIdx >= 0 ? pending.splice(eventIdx, 1)[0]! : null;
    const who = action ?? event;
    const base = after ?? before ?? {};
    rows.push({
      id: randomUUID(),
      occurred_at: who?.occurred_at ?? now,
      org_id: (base.org_id as string) ?? who?.org_id ?? actor?.org_id ?? null,
      actor_id: who?.actor_id ?? actor?.actor_id ?? null,
      actor_name: who?.actor_name ?? actor?.actor_name ?? null,
      actor_email: who?.actor_email ?? actor?.actor_email ?? null,
      actor_role: who?.actor_role ?? actor?.actor_role ?? null,
      source: "change",
      module: spec.module,
      action: action
        ? qualify(spec.entityType, action.action)
        : (event?.event_key ?? `${spec.entityType}.${verb}`),
      event_key: event?.event_key ?? null,
      entity_type: spec.entityType,
      entity_id: op.id,
      entity_label: spec.label?.(base) ?? action?.entity_label ?? null,
      project_id: spec.projectField
        ? ((base[spec.projectField] as string) ?? null)
        : (action?.project_id ?? null),
      before_data:
        verb === "create"
          ? null
          : redact(
              spec,
              op.kind === "delete" || verb === "delete"
                ? before
                : pick(before!, fields)
            ),
      after_data:
        op.kind === "delete"
          ? null
          : redact(spec, verb === "create" ? after : pick(after!, fields)),
      changed_fields:
        verb === "create"
          ? Object.keys(after ?? {})
          : op.kind === "delete"
            ? []
            : fields,
      ip: who?.ip ?? actor?.ip ?? null,
      user_agent: who?.user_agent ?? actor?.user_agent ?? null,
      session_id: who?.session_id ?? actor?.session_id ?? null,
      request_id: who?.request_id ?? actor?.request_id ?? null,
      metadata: { ...(action?.metadata ?? {}), verb },
    });
  }

  for (const a of pending) {
    rows.push({
      ...a,
      action:
        a.source === "action" ? qualify(a.entity_type, a.action) : a.action,
      id: randomUUID(),
      module: moduleForEntity(a.entity_type),
      actor_id:
        a.actor_id ?? (a.source === "auth" ? null : (actor?.actor_id ?? null)),
      actor_name:
        a.actor_name ??
        (a.source === "auth" ? null : (actor?.actor_name ?? null)),
      actor_email:
        a.actor_email ??
        (a.source === "auth" ? null : (actor?.actor_email ?? null)),
      actor_role:
        a.actor_role ??
        (a.source === "auth" ? null : (actor?.actor_role ?? null)),
      ip: a.ip ?? actor?.ip ?? null,
      user_agent: a.user_agent ?? actor?.user_agent ?? null,
      session_id: a.session_id ?? actor?.session_id ?? null,
    });
  }

  rows.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  return rows;
}

/**
 * `rows` plus one `<entity>.seed` row for each collection this worker
 * claimed in `markInitialized` (never for one another worker claimed first).
 */
function withSeedAuditRows(rows: AuditInsert[], claimed: ReadonlySet<string>) {
  if (!claimed.size) return rows;
  const now = new Date().toISOString();
  const out = [...rows];
  for (const key of claimed) {
    const spec = SPEC_BY_KEY.get(key);
    if (!spec || spec.noAudit || spec.reference) continue;
    const count = persistGlobal().containers.get(key);
    const n = count
      ? count.kind === "array"
        ? count.value.length
        : count.kind === "map"
          ? count.value.size
          : 1
      : 0;
    out.push({
      id: randomUUID(),
      occurred_at: now,
      org_id: null,
      actor_id: null,
      actor_name: null,
      actor_email: null,
      actor_role: null,
      source: "system",
      module: spec.module,
      action: `${spec.entityType}.seed`,
      event_key: null,
      entity_type: spec.entityType,
      entity_id: null,
      entity_label: `${spec.table}: ${n} row(s) initialised`,
      project_id: null,
      before_data: null,
      after_data: null,
      changed_fields: [],
      ip: null,
      user_agent: null,
      session_id: null,
      request_id: null,
      metadata: { rows: n },
    });
  }
  out.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  return out;
}

// ---------------------------------------------------------------- sync loop

function computeOps() {
  const st = syncState();
  const g = persistGlobal();
  const ops: Op[] = [];
  const seeded: string[] = [];
  const touched = g.touched;
  const limitToTouched = touched.size > 0 && !st.diffAll;
  const idleSkip =
    !limitToTouched && !st.diffAll && g.initialized.size > 0;
  const tasksEvicted =
    g.sotEvicted.has("tasks") || !shouldDiffCollection("tasks");
  const order = ENTITY_SPECS.map((s) => s.key);
  const containers = Array.from(g.containers.values()).sort(
    (a, b) => order.indexOf(a.key) - order.indexOf(b.key)
  );
  const deletes: Op[] = [];
  for (const c of containers) {
    const spec = SPEC_BY_KEY.get(c.key);
    if (!spec) continue;
    if (!shouldDiffCollection(c.key)) continue;
    // Never flush task children while parent tasks SoT is evicted — upserts
    // would FK-fail and poison the retry loop.
    if (tasksEvicted && TASK_CHILD_KEYS.has(c.key)) {
      g.touched.delete(c.key);
      continue;
    }
    if (limitToTouched && !touched.has(c.key) && g.initialized.has(c.key)) {
      continue;
    }
    // Idle persist ticks have no touched keys and no kick(): seed first-empty
    // collections only. Never rewrite live schedule/task rows from JSON drift.
    if (idleSkip && g.initialized.has(c.key)) continue;
    if (!g.initialized.has(c.key)) seeded.push(c.key);
    const prev = st.synced.get(c.key) ?? new Map<string, Synced>();
    const seen = new Set<string>();
    for (const [id, row, pos] of entriesOf(c, spec)) {
      seen.add(id);
      const json = JSON.stringify(row);
      const old = prev.get(id);
      if (!old) {
        ops.push({
          kind: "upsert",
          spec,
          id,
          row,
          json,
          pos,
          fields: null,
          before: null,
        });
      } else if (!sameJson(old.json, json)) {
        const parsed = JSON.parse(json) as Row;
        const before = syncedBefore(old);
        const fields = changedFields(before, parsed);
        if (fields.length) {
          ops.push({
            kind: "upsert",
            spec,
            id,
            row,
            json,
            pos,
            fields,
            before,
          });
        } else if (old.pos !== pos) {
          ops.push({ kind: "move", spec, id, pos, json, row });
        } else {
          prev.set(id, { json: keepJson(json), pos });
        }
      } else if (old.pos !== pos) {
        ops.push({ kind: "move", spec, id, pos, json, row });
      }
    }
    for (const [id, old] of prev) {
      if (!seen.has(id))
        deletes.push({ kind: "delete", spec, id, before: syncedBefore(old) });
    }
    st.synced.set(c.key, prev);
  }
  return { ops: [...ops, ...deletes.reverse()], seeded };
}

function markSynced(op: Op) {
  const st = syncState();
  const map = st.synced.get(op.spec.key) ?? new Map<string, Synced>();
  if (op.kind === "delete") map.delete(op.id);
  else map.set(op.id, { json: keepJson(op.json), pos: op.pos });
  st.synced.set(op.spec.key, map);
}

/**
 * Record first-time collections; returns the keys this call inserted.
 *
 * Every worker that boots before the first one commits sees a new
 * collection as uninitialised; before 1.24.1 each wrote its own `.seed`
 * audit row, so seeds showed up once per worker. The primary key decides: a
 * racing INSERT waits for the other transaction, then inserts nothing, so
 * exactly one worker gets the key back and writes the seed row.
 */
async function markInitialized(
  db: Queryable,
  keys: string[]
): Promise<Set<string>> {
  const g = persistGlobal();
  const claimed = new Set<string>();
  for (const key of keys) {
    const { rows } = await db.query<{ key: string }>(
      "INSERT INTO persisted_collections (key) VALUES ($1) ON CONFLICT (key) DO NOTHING RETURNING key",
      [key]
    );
    if (rows.length) claimed.add(key);
    g.initialized.add(key);
  }
  return claimed;
}

/** Clear marks this flush has written; a mark made since `seen` stays. */
function clearFlushedTouched(
  keys: Iterable<string>,
  seen: ReadonlyMap<string, number>
) {
  const g = persistGlobal();
  for (const key of keys) {
    if (g.touchSeq.get(key) === seen.get(key)) g.touched.delete(key);
  }
}

let fkRankCache: Map<string, number> | null = null;

/**
 * Spec key → depth in the FK graph (parents 0, children deeper). Self
 * references (tasks.parent_id) are ignored; cycles fall back to spec order.
 */
function fkRanks(): Map<string, number> {
  if (fkRankCache) return fkRankCache;
  const byTable = new Map(ENTITY_SPECS.map((sp) => [sp.table, sp]));
  const rank = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (spec: EntitySpec): number => {
    const known = rank.get(spec.key);
    if (known != null) return known;
    if (visiting.has(spec.key)) return 0;
    visiting.add(spec.key);
    let d = 0;
    for (const fk of spec.fks ?? []) {
      const parent = byTable.get(fk.ref);
      if (parent && parent.key !== spec.key) d = Math.max(d, depth(parent) + 1);
    }
    visiting.delete(spec.key);
    rank.set(spec.key, d);
    return d;
  };
  for (const spec of ENTITY_SPECS) depth(spec);
  fkRankCache = rank;
  return rank;
}

/** Parents before children for writes; children before parents for deletes. */
export function orderOpsForForeignKeys(ops: Op[]): Op[] {
  const rank = fkRanks();
  const r = (op: Op) => rank.get(op.spec.key) ?? 0;
  const writes = ops.filter((o) => o.kind !== "delete");
  const deletes = ops.filter((o) => o.kind === "delete");
  // Array.prototype.sort is stable: same-table order (tasks parent→child) holds.
  writes.sort((a, b) => r(a) - r(b));
  deletes.sort((a, b) => r(b) - r(a));
  return [...writes, ...deletes];
}

/** Changes one pass could not write, for the person who made them. */
type SyncResult = { notSaved: string[] };

async function runSync(actor: RequestActor | null): Promise<SyncResult> {
  const st = syncState();
  const db = st.db;
  if (!db) return { notSaved: [] };
  // Conversation pushes queued so far have their rows in RAM now, so this
  // diff writes them; send them the moment those rows are committed (1.20.0).
  const talk = takeQueuedTalk();
  let talkSent = !talk.length;
  const sendTalk = async () => {
    if (talkSent) return;
    talkSent = true;
    await publishTalk(talk);
  };
  try {
    return await runSyncInner(actor, st, db, sendTalk);
  } finally {
    await sendTalk();
  }
}

function clearFailure(st: SyncState, op: Op) {
  const k = `${op.spec.key}:${op.id}`;
  st.failures.delete(k);
  st.failedJson.delete(k);
}

/** Postgres is unreachable or shutting down, rather than refusing this row. */
function isConnectionError(err: unknown) {
  const code = String((err as { code?: unknown } | null)?.code ?? "");
  return !/^[0-9A-Z]{5}$/.test(code) || /^(08|53|57)/.test(code);
}

async function runSyncInner(
  actor: RequestActor | null,
  st: ReturnType<typeof syncState>,
  db: Db,
  sendTalk: () => Promise<void>
): Promise<SyncResult> {
  const g = persistGlobal();
  const touchedSnapshot = [...g.touched];
  const seenTouches = new Map(g.touchSeq);
  const seenKick = st.diffAllSeq;
  /** Everything is written, unless something changed during this pass. */
  const settle = () => {
    st.kicksSaved = seenKick;
    if (g.touched.size || g.pendingAudit.length || st.diffAllSeq !== seenKick) return;
    st.dirtySince = null;
    st.diffAll = false;
  };
  // Drop RAM orphans before diffing so FK poison never enters the batch.
  pruneOrphanTaskChildren();
  const { ops: rawOps, seeded } = computeOps();
  const ops = orderOpsForForeignKeys(rawOps);
  const annotations = g.pendingAudit.splice(0, g.pendingAudit.length);
  if (!ops.length && !annotations.length && !seeded.length) {
    clearFlushedTouched(touchedSnapshot, seenTouches);
    settle();
    return { notSaved: [] };
  }
  const audit = buildAuditRows(ops, annotations, actor);
  try {
    let bumped = new Map<string, number>();
    await db.transaction(async (tx) => {
      await applyOpsBatched(tx, ops);
      bumped = await bumpGenerations(tx, generationKeys(ops));
      const claimed = await markInitialized(tx, seeded);
      // Last: holds the audit chain lock until COMMIT.
      await appendAuditRows(tx, withSeedAuditRows(audit, claimed));
    }, { orgId: actor?.org_id });
    noteOwnWrite(bumped);
    for (const op of ops) {
      markSynced(op);
      clearFailure(st, op);
    }
    // Touched but unchanged collections are settled as well.
    clearFlushedTouched(
      [...touchedSnapshot, ...ops.map((o) => o.spec.key), ...seeded],
      seenTouches
    );
    settle();
    st.lastOkAt = Date.now();
    // Before live_events: that path takes a cluster lock and may coalesce.
    await sendTalk();
    if (liveOpsShouldNotify(ops, st.publishLive)) {
      await publishLiveFromOps(ops, actor?.actor_id ?? null).catch((pubErr) =>
        console.warn("[live] publish failed:", (pubErr as Error).message)
      );
    }
    return { notSaved: [] };
  } catch (err) {
    st.lastErrorAt = Date.now();
    const notSaved: string[] = [];
    console.warn(
      "[persistence] batch write failed, retrying row by row:",
      (err as Error).message
    );
    const resolvedIds = new Set<string>();
    const writtenIds = new Set<string>();
    let quarantined = 0;
    // Multi-pass: a row whose parent (calendar, project, task…) is later in
    // the batch fails its FK on the first pass. Retry FK failures while each
    // pass still makes progress; only rows that can never land are
    // quarantined. (Single-pass quarantine silently dropped every imported
    // task that referenced a working calendar.)
    let pending = ops;
    for (let pass = 0; pending.length; pass++) {
      const fkRetry: { op: Op; msg: string }[] = [];
      for (const op of pending) {
        try {
          let bumped = new Map<string, number>();
          await db.transaction(
            async (tx) => {
              await applyOp(tx, op);
              bumped = await bumpGenerations(tx, generationKeys([op]));
            },
            { orgId: actor?.org_id }
          );
          noteOwnWrite(bumped);
          markSynced(op);
          resolvedIds.add(op.id);
          writtenIds.add(op.id);
          clearFailure(st, op);
        } catch (rowErr) {
          const k = `${op.spec.key}:${op.id}`;
          const msg = (rowErr as Error).message;
          if (op.kind === "upsert" && FK_POISON_RE.test(msg)) {
            fkRetry.push({ op, msg });
            continue;
          }
          if (st.failures.get(k) !== msg) {
            console.error(`[persistence] ${op.kind} ${k} failed:`, msg);
            st.failures.set(k, msg);
          }
          // A row that kept failing before this save is not this person's.
          const json = op.kind === "delete" ? "" : jsonText(op.json);
          if (st.failedJson.get(k) !== json || isConnectionError(rowErr)) {
            notSaved.push(op.spec.key);
          }
          st.failedJson.set(k, json);
        }
      }
      const progressed = fkRetry.length < pending.length;
      if (!fkRetry.length) break;
      if (progressed && pass < 20) {
        pending = fkRetry.map((r) => r.op);
        continue;
      }
      for (const { op, msg } of fkRetry) {
        if (quarantineFkPoison(op, msg)) {
          quarantined += 1;
          resolvedIds.add(op.id); // resolved — do not keep dirty for this id
          notSaved.push(op.spec.key);
        }
      }
      break;
    }
    if (quarantined > 0) {
      console.warn(
        `[persistence] quarantined ${quarantined} FK poison row(s) after batch failure`
      );
    }
    const failedKeys = new Set(
      ops.filter((o) => !resolvedIds.has(o.id)).map((o) => o.spec.key)
    );
    try {
      const keep = audit.filter(
        (r) => r.source !== "change" || writtenIds.has(r.entity_id ?? "")
      );
      await db.transaction(
        async (tx) => {
          const claimed = await markInitialized(
            tx,
            seeded.filter((k) => !failedKeys.has(k))
          );
          await appendAuditRows(tx, withSeedAuditRows(keep, claimed));
        },
        { orgId: actor?.org_id }
      );
    } catch (auditErr) {
      console.error(
        "[persistence] audit write failed:",
        (auditErr as Error).message
      );
      g.pendingAudit.unshift(...annotations);
    }
    const stillFailing = ops.some((o) => !resolvedIds.has(o.id));
    if (stillFailing) st.dirtySince = Date.now();
    await sendTalk();
    const writtenOps = ops.filter((o) => writtenIds.has(o.id));
    // A collection with a row still to write keeps its mark, so the timer
    // tries that row again.
    clearFlushedTouched(
      ops.map((o) => o.spec.key).filter((k) => !failedKeys.has(k)),
      seenTouches
    );
    // Re-clear child touches resolved by quarantine.
    clearFlushedTouched(
      [...TASK_CHILD_KEYS].filter(
        (key) => ![...st.failures.keys()].some((k) => k.startsWith(`${key}:`))
      ),
      seenTouches
    );
    if (stillFailing) for (const key of failedKeys) g.touched.add(key);
    // Keeps the pass open while a mark is left.
    settle();
    if (liveOpsShouldNotify(writtenOps, st.publishLive)) {
      await publishLiveFromOps(writtenOps, actor?.actor_id ?? null).catch(
        (pubErr) =>
          console.warn("[live] publish failed:", (pubErr as Error).message)
      );
    }
    return { notSaved };
  }
}

/**
 * Write every pending change now. Concurrent callers chain so `await` does not
 * return while another waiter's follow-up pass still owns unwritten RAM (the
 * previous single `again` flag let the second waiter return early, which 404'd
 * import → /projects/{id}/schedule on a different worker).
 */
export async function flushPersistence(
  actor: RequestActor | null = null,
  opts?: FlushPersistenceOpts
): Promise<void> {
  const st = syncState();
  if (!st.db) return;
  if (liveFlushShouldPublish(opts)) st.publishLive = true;
  const strict = opts?.strict ?? liveFlushShouldPublish(opts);
  if (st.running) st.again = true;
  const prev = st.running ?? Promise.resolve();
  const mine = prev
    .catch(() => undefined)
    .then(async () => {
      if (opts?.all) st.diffAll = true;
      let result: SyncResult;
      do {
        st.again = false;
        result = await runSync(actor);
      } while (st.again);
      st.publishLive = false;
      if (strict && result.notSaved.length) {
        throw new NotSavedError([...new Set(result.notSaved)]);
      }
    })
    .catch((err) => {
      st.lastErrorAt = Date.now();
      throw err;
    });
  // The caller gets the error from `mine`; the chain itself never rejects.
  const wrapped = mine
    .catch(() => undefined)
    .finally(() => {
      if (st.running === wrapped) st.running = null;
    });
  st.running = wrapped;
  await mine;
}

// ---------------------------------------------------------------- atomic RAM change

export type CommitRamChangeOpts = {
  actor: RequestActor | null;
  /** Abort between write batches: the transaction rolls back, RAM reverts. */
  signal?: AbortSignal;
  /** Rows written so far, out of the rows this change touched. */
  onProgress?: (done: number, total: number) => void;
  /** Called once the change is in RAM, before the SQL write starts. */
  onWriteStart?: (total: number) => void;
};

export class RamChangeAbortedError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "AbortError";
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new RamChangeAbortedError();
}

const opKey = (op: Op) => `${op.spec.key}\u0000${op.id}`;

function restoreInPlace(target: Row, before: Row) {
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, before);
}

/**
 * Undo the RAM side of `ops` (computed against `st.synced`, so `before` is
 * the last committed row): drop rows the change added, put changed rows
 * back, re-insert deleted ones. Promoted sibling arrays (task dependencies,
 * checklists…) come back from the shallow copies taken before the change.
 */
function revertRamOps(ops: Op[], siblings: Map<string, Row[]>) {
  const g = persistGlobal();
  const byKey = new Map<string, Op[]>();
  for (const op of ops) {
    const list = byKey.get(op.spec.key);
    if (list) list.push(op);
    else byKey.set(op.spec.key, [op]);
  }
  for (const [key, list] of byKey) {
    const c = g.containers.get(key);
    const spec = SPEC_BY_KEY.get(key);
    if (!c || !spec) continue;
    const added = new Set<string>();
    const changed = new Map<string, Row>();
    const deleted: { id: string; row: Row; pos: number }[] = [];
    for (const op of list) {
      if (op.kind === "upsert" && !op.before) added.add(op.id);
      else if (op.kind === "upsert" && op.before) changed.set(op.id, op.before);
      else if (op.kind === "delete") {
        const pos = syncState().synced.get(key)?.get(op.id)?.pos ?? Infinity;
        deleted.push({ id: op.id, row: op.before, pos });
      }
    }
    if (c.kind === "array") {
      const a = c.value;
      let w = 0;
      for (let r = 0; r < a.length; r++) {
        const row = a[r]!;
        const id = String(row?.[spec.pk]);
        if (added.has(id)) continue;
        const before = changed.get(id);
        if (before) restoreInPlace(row, before);
        a[w++] = row;
      }
      a.length = w;
      deleted.sort((x, y) => x.pos - y.pos);
      for (const d of deleted) a.splice(Math.min(d.pos, a.length), 0, d.row);
    } else if (c.kind === "map") {
      for (const id of added) c.value.delete(id);
      for (const [id, before] of changed) {
        const row = c.value.get(id);
        if (row) restoreInPlace(row, before);
        else c.value.set(id, before);
      }
      for (const d of deleted) c.value.set(d.id, d.row);
    } else {
      const before = changed.get("default");
      if (before) {
        const { [spec.pk]: _pk, ...rest } = before;
        void _pk;
        restoreInPlace(c.value, rest);
      }
    }
  }
  for (const [key, rows] of siblings) {
    const c = g.containers.get(key);
    if (c?.kind !== "array") continue;
    c.value.length = 0;
    for (const r of rows) c.value.push(r);
  }
}

/**
 * Apply a synchronous RAM change and write exactly what it changed in ONE
 * transaction, with batched statements (1.27.0, large imports).
 *
 * - Holds this worker's flush chain, so no other flush writes the change's
 *   rows outside the transaction. Changes already pending are written first.
 * - If the write fails, or `signal` aborts between batches, the transaction
 *   rolls back and RAM is put back as it was: no partial records in SQL or
 *   RAM. The error is rethrown (`RamChangeAbortedError` on cancel).
 * - Without a database (memory backend) it just runs `mutate`.
 */
export async function commitRamChange<T>(
  mutate: () => T,
  opts: CommitRamChangeOpts
): Promise<T> {
  const st = syncState();
  const db = st.db;
  throwIfAborted(opts.signal);
  if (!db) return mutate();
  const g = persistGlobal();
  const prev = st.running ?? Promise.resolve();
  let result!: T;
  const mine = prev
    .catch(() => undefined)
    .then(async () => {
      // Write what other requests left pending, so the import transaction
      // holds only the import. A row that keeps failing stays out of it.
      for (let n = 0; n < 3 && hasPendingPersistence(); n++) {
        await runSync(opts.actor);
      }
      throwIfAborted(opts.signal);
      const priorDiffAll = st.diffAll;
      st.diffAll = true;
      let pre: Set<string> | null = null;
      if (hasPendingPersistence()) {
        pre = new Set(computeOps().ops.map(opKey));
      }
      const siblings = new Map<string, Row[]>();
      for (const key of PROMOTED_COLLECTION_KEYS) {
        const c = g.containers.get(key);
        if (c?.kind === "array") siblings.set(key, c.value.slice());
      }
      const initializedBefore = new Set(g.initialized);
      const auditMark = g.pendingAudit.length;
      // Synchronous from here to computeOps: nothing else can touch RAM.
      result = mutate();
      const annotations = g.pendingAudit.splice(auditMark);
      st.diffAll = true;
      const computed = computeOps();
      st.diffAll = priorDiffAll;
      const ops = orderOpsForForeignKeys(
        pre ? computed.ops.filter((o) => !pre!.has(opKey(o))) : computed.ops
      );
      if (!ops.length && !annotations.length && !computed.seeded.length) return;
      const audit = buildAuditRows(ops, annotations, opts.actor);
      const total = ops.length;
      let done = 0;
      opts.onWriteStart?.(total);
      try {
        let bumped = new Map<string, number>();
        await db.transaction(
          async (tx) => {
            await applyOpsBatched(tx, ops, (n) => {
              done += n;
              opts.onProgress?.(Math.min(done, total), total);
              throwIfAborted(opts.signal);
            });
            bumped = await bumpGenerations(tx, generationKeys(ops));
            const claimed = await markInitialized(tx, computed.seeded);
            await appendAuditRows(tx, withSeedAuditRows(audit, claimed));
            // Last chance to cancel before COMMIT.
            throwIfAborted(opts.signal);
          },
          { orgId: opts.actor?.org_id }
        );
        noteOwnWrite(bumped);
        for (const op of ops) {
          markSynced(op);
          clearFailure(st, op);
        }
        st.lastOkAt = Date.now();
        if (ops.length) {
          await publishLiveFromOps(ops, opts.actor?.actor_id ?? null).catch(
            (pubErr) =>
              console.warn("[live] publish failed:", (pubErr as Error).message)
          );
        }
      } catch (err) {
        revertRamOps(ops, siblings);
        g.initialized.clear();
        for (const k of initializedBefore) g.initialized.add(k);
        if (!(err instanceof RamChangeAbortedError)) {
          st.lastErrorAt = Date.now();
          console.warn(
            "[persistence] atomic change rolled back:",
            (err as Error).message
          );
        }
        throw err;
      }
    });
  const wrapped = mine
    .catch(() => undefined)
    .finally(() => {
      if (st.running === wrapped) st.running = null;
    });
  st.running = wrapped;
  await mine;
  return result;
}

/**
 * Write-behind status for /api/health. Deliberately omits error messages and
 * row ids (constraint errors can echo row values); those go to the server log.
 */
export function persistenceHealth() {
  const st = syncState();
  if (!st.db) return { status: "off" as const };
  const now = Date.now();
  const pendingMs = st.dirtySince ? now - st.dirtySince : 0;
  const failingTables = Array.from(
    new Set(Array.from(st.failures.keys()).map((k) => k.slice(0, k.indexOf(":"))))
  ).sort();
  const degraded = st.failures.size > 0 || pendingMs > 30_000;
  const hw = hardwareLimits();
  return {
    status: degraded ? ("degraded" as const) : ("ok" as const),
    failing_rows: st.failures.size,
    failing_tables: failingTables,
    pending_for_ms: pendingMs,
    last_ok_at: st.lastOkAt ? new Date(st.lastOkAt).toISOString() : null,
    last_error_at: st.lastErrorAt ? new Date(st.lastErrorAt).toISOString() : null,
    backend: st.db.kind === "pg" ? ("postgres" as const) : ("pglite" as const),
    describe: st.db.describe,
    sql_sot: st.db.kind === "pg",
    rls: st.db.kind === "pg" && st.db.rls === true,
    pool_max: st.db.poolMax ?? hw.poolMax,
    workers: Number(process.env.PM_TU_WORKERS) || hw.workers,
    cpu: hw.performanceCpus,
    cpu_logical: hw.logicalCpus,
    ram_mib: hw.ramMiB,
    pg_max_connections: hw.pgMaxConnections,
    tls: process.env.PM_TU_TLS === "1",
    sot_hydrated_keys: persistGlobal().hydrated.size,
    rss_mib: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    heap_used_mib: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
  };
}

/**
 * Collections where SQL is the concurrent source of truth (reload when idle).
 * RAM is a write-through cache; two users' saves persist as separate rows.
 */
export const SQL_SOT_KEYS = new Set([
  "projects",
  "project_members",
  "tasks",
  "task_dependencies",
  "task_checklist_items",
  "task_comments",
  // Must hydrate/evict with tasks — orphan events left in RAM while tasks
  // were SQL-SoT-only caused infinite FK retry storms on flush.
  "task_status_events",
  "task_date_changes",
  "task_status_updates",
  // At risk / Blocked episodes (1.46.0): a task child, beside its pulses.
  "task_risk_episodes",
  // Flag blocker / Request input (1.12.0): a task child, like pulses.
  "input_requests",
  // Recurring task patterns (release E): edited beside their tasks.
  "task_recurrences",
  "purchase_requests",
  "purchase_request_items",
  "purchase_orders",
  "purchase_order_lines",
  "po_task_links",
  "deliveries",
  "approvals",
  "budget_lines",
  "cost_entries",
  "forecast_lines",
  "users",
  "user_sessions",
  // Invite / reset links (1.26.0): issued on one worker, opened on another.
  "account_link_tokens",
  "procurement_packages",
  // Leftover RAM caches that were last-write-wins on v1.0.62
  "file_objects",
  "documents",
  "document_task_links",
  // Meeting notes (1.14.0): two people can autosave the same note.
  "meeting_notes",
  "meeting_note_task_links",
  "daily_logs",
  "timesheet_entries",
  "site_photos",
  "rfis",
  "submittals",
  "change_orders",
  "punch_items",
  "inspections",
  "meetings",
  "drawing_pins",
  "notifications",
  "mentions",
  // Needs my input → Acknowledge on approvals / ball in court (1.12.0).
  "inbox_acks",
  "in_record_alerts",
  "user_notification_prefs",
  "notification_rules",
  "report_runs",
  "report_schedules",
  "master_schedules",
  "master_schedule_members",
  "master_interface_links",
  // Handover notes and who has seen them (1.13.0).
  "project_handover_notes",
  "project_handover_reads",
]);

/** Child collections that require a parent row in `tasks` (FK task_id). */
export const TASK_CHILD_KEYS = new Set([
  "task_status_events",
  "task_date_changes",
  "task_status_updates",
  "task_risk_episodes",
  "input_requests",
  "task_comments",
  "task_checklist_items",
  "task_dependencies",
  "meeting_note_task_links",
]);

const FK_POISON_RE = /foreign key constraint|violates foreign key/i;

/** Auth maps that `getSession` / login read before a page hydrates SoT. */
export const SQL_SOT_RESIDENT_KEYS = new Set([
  "users",
  "user_sessions",
  "account_link_tokens",
]);

/** Drop heavy SoT this long after the last request so idle workers free RAM. */
const IDLE_SQL_SOT_MS = (() => {
  // With generation-checked reloads an idle worker keeping RAM is cheap to
  // revalidate; evicting forces a full SELECT * on the next request.
  // 30 min default: the first click after a short pause should not wait on a
  // full reload of every table.
  const n = Number(process.env.PM_TU_SOT_IDLE_MS);
  return Number.isFinite(n) && n >= 1000 ? n : 30 * 60_000;
})();

export function shouldDiffCollection(key: string) {
  return !persistGlobal().sotEvicted.has(key);
}

function evictableSqlSotKeys() {
  return [...SQL_SOT_KEYS].filter((k) => !SQL_SOT_RESIDENT_KEYS.has(k));
}

function sqlSotHeavyHydrated() {
  const g = persistGlobal();
  return evictableSqlSotKeys().some((k) => !g.sotEvicted.has(k));
}

/**
 * True when every evictable SQL SoT *container* in this worker is in RAM.
 * Ignores schema keys that were never imported (no container) so a full
 * hydrate is not a no-op forever. False on partial hydrate after a LISTEN
 * overlap with eviction — the next request must reload the rest.
 */
export function sqlSotContainersHydrated() {
  const g = persistGlobal();
  let seen = 0;
  for (const key of evictableSqlSotKeys()) {
    if (!g.containers.has(key)) continue;
    seen += 1;
    if (g.sotEvicted.has(key)) return false;
  }
  return seen > 0;
}

/** Idle LISTEN must not materialise heavy SoT into a fully evicted worker. */
export function shouldSkipListenReload() {
  return !sqlSotHeavyHydrated();
}

/**
 * Drop SQL SoT collections from this worker except users/sessions.
 * computeOps skips evicted keys so empty arrays are not flushed as deletes.
 */
export function evictIdleSqlSot(opts?: { force?: boolean }) {
  const st = syncState();
  const g = persistGlobal();
  if (!opts?.force) {
    if (!st.db || st.db.kind !== "pg") return false;
    if (st.inFlight > 0 || st.streams > 0) return false;
    if (g.touched.size > 0) return false;
    if (st.running) return false;
    if (Date.now() - (st.lastActiveAt || 0) < IDLE_SQL_SOT_MS) return false;
  }
  if (!sqlSotHeavyHydrated() && !opts?.force) return false;
  for (const key of evictableSqlSotKeys()) {
    const c = g.containers.get(key);
    if (c?.kind === "array") c.value.splice(0, c.value.length);
    else if (c?.kind === "map") c.value.clear();
    else if (c?.kind === "record") {
      for (const k of Object.keys(c.value)) delete c.value[k];
    }
    g.snapshot?.delete(key);
    st.synced.delete(key);
    g.hydrated.delete(key);
    g.sotEvicted.add(key);
  }
  for (const spec of specsForKeys(new Set(evictableSqlSotKeys()))) {
    st.loadedGen.delete(spec.key);
    st.loadedProjectGen.delete(spec.key);
  }
  return true;
}

function applyLoadedSnapshot(snapshot: Map<string, Row[]>, keys?: Set<string>) {
  const g = persistGlobal();
  if (!g.snapshot) g.snapshot = snapshot;
  else {
    for (const [key, rows] of snapshot) g.snapshot.set(key, rows);
  }
  // Re-attaches children for the reloaded parents only.
  rehydrateContainersFromSnapshot(keys);
  clearEvictionOfUnopened(keys ?? snapshot.keys());
  rebuildSynced(keys, SNAPSHOT_POSITIONS.get(snapshot));
}

/** Synced position of row `i`: its stored sort_order when rows were left out. */
function syncedPos(stored: number[] | undefined, rows: readonly Row[], i: number) {
  return stored && stored.length === rows.length ? stored[i]! : i;
}

function rebuildSynced(keys?: Set<string>, positions?: Map<string, number[]>) {
  const st = syncState();
  const snapshot = persistGlobal().snapshot;
  if (!snapshot) return;
  for (const spec of ENTITY_SPECS) {
    if (
      keys &&
      !keys.has(spec.key) &&
      !spec.children?.some((c) => c.collectionKey && keys.has(c.collectionKey))
    ) {
      continue;
    }
    const rows = snapshot.get(spec.key) ?? [];
    const stored = positions?.get(spec.key);
    const map = new Map<string, Synced>();
    rows.forEach((row, i) => {
      let shaped = row;
      if (spec.container === "record") {
        const { [spec.pk]: _pk, ...rest } = row;
        void _pk;
        shaped = { ...rest, [spec.pk]: String(row[spec.pk]) };
      }
      const json = keepJson(JSON.stringify(shaped));
      map.set(String(row[spec.pk]), {
        json,
        pos: spec.container === "record" ? 0 : syncedPos(stored, rows, i),
      });
    });
    st.synced.set(spec.key, map);
  }
}

/**
 * Push RAM → SQL, then (when no other request is mutating) reload SoT
 * collections from Postgres so sequential users do not last-write-win in RAM.
 *
 * Do not call this from getSession / login POST / RSC chrome. Those paths
 * must stay off the flush+full-snapshot wait (see trackRequestForPersistence
 * and authenticateLocalLogin). Mutations that need a fresh snapshot call this
 * themselves.
 */
export async function preparePgRequest(
  actor: RequestActor | null = null,
  opts?: { forceReload?: boolean }
) {
  const st = syncState();
  if (!st.db || st.db.kind !== "pg") return;
  if (hasPendingPersistence()) await flushPersistence(actor);
  if (st.inFlight > 0 && !opts?.forceReload) {
    await refreshStaleCollections();
    return;
  }
  await reloadChanged(st.db, SQL_SOT_KEYS);
  await refreshStaleCollections();
  st.lastActiveAt = Date.now();
}

/**
 * Load SQL SoT into this worker if it was evicted. Does not flush — login
 * GET/POST and getSession must not wait on a full snapshot write-behind.
 */
export async function ensureSqlSotHydrated() {
  const st = syncState();
  if (!st.db || st.db.kind !== "pg") return;
  st.lastActiveAt = Date.now();
  if (sqlSotContainersHydrated()) {
    await refreshStaleCollections();
    return;
  }
  await reloadChanged(st.db, SQL_SOT_KEYS);
  await refreshStaleCollections();
}

export function requestStarted() {
  const st = syncState();
  st.inFlight += 1;
  st.lastActiveAt = Date.now();
}

/**
 * A live stream stays open for as long as the page does. Counted as a request
 * at work, it kept the timer from writing this worker's unsaved edits (1.57.1).
 */
export function streamStarted() {
  const st = syncState();
  st.streams += 1;
  st.lastActiveAt = Date.now();
}

export function streamFinished() {
  const st = syncState();
  st.streams = Math.max(0, st.streams - 1);
  st.lastActiveAt = Date.now();
}

export function requestFinished() {
  const st = syncState();
  st.inFlight = Math.max(0, st.inFlight - 1);
  st.lastActiveAt = Date.now();
}

function startTimer() {
  const st = syncState();
  if (st.timer) return;
  st.timer = setInterval(() => {
    // Request-scoped user flushes own the write. Do not mark idle traffic dirty.
    if (st.inFlight > 0) return;
    if (!hasPendingPersistence()) {
      evictIdleSqlSot();
      return;
    }
    void flushPersistence(null, { live: false })
      .then(() => evictIdleSqlSot())
      .catch((err) => console.error("[persistence] flush failed:", err));
  }, 750);
  st.timer.unref();

  const finalFlush = async () => {
    try {
      await flushPersistence(null, { live: false });
    } catch {
      // best effort on shutdown
    }
  };
  process.once("beforeExit", finalFlush);
}

// ---------------------------------------------------------------- boot

export async function bootPersistence(opts?: {
  onHydrated?: () => Promise<void>;
}) {
  const st = syncState();
  const g = persistGlobal();
  if (st.db) return st.db;
  g.hydrationPending = true;
  try {
    const db = await getDb();
    await migrate(db);
    const initialized = (
      await db.query<{ key: string }>("SELECT key FROM persisted_collections")
    ).rows.map((r) => r.key);
    g.initialized = new Set(initialized);
    const bootGens = await readGenerations(
      db,
      ENTITY_SPECS.map((spec) => spec.key)
    );
    const bootProjectGens = await readProjectGenerations(
      db,
      ENTITY_SPECS.filter(projectScoped).map((spec) => spec.key)
    );
    const snapshot = await loadSnapshot(db);
    for (const spec of ENTITY_SPECS) {
      st.loadedGen.set(spec.key, bootGens.get(spec.key) ?? 0);
    }
    for (const [key, pg] of bootProjectGens) {
      st.loadedProjectGen.set(key, new Map(pg.projects));
    }
    g.snapshot = snapshot;
    for (const key of PROMOTED_COLLECTION_KEYS) {
      if (!g.snapshot.has(key)) g.snapshot.set(key, []);
    }
    // Classify first-empty vs live before any further await so a concurrent
    // layout/ensureDemoSeed cannot insert CHAG-01 meanwhile.
    const seedMode = lockDemoSeedMode();
    rehydrateContainersFromSnapshot();
    g.hydrationPending = false;
    console.log(`[persistence] demo seed: ${seedMode}`);
    const bootPositions = SNAPSHOT_POSITIONS.get(snapshot);
    for (const spec of ENTITY_SPECS) {
      const rows = snapshot.get(spec.key) ?? [];
      const stored = bootPositions?.get(spec.key);
      st.synced.set(
        spec.key,
        new Map(
          rows.map((row, i) => {
            const json = keepJson(JSON.stringify(row));
            return [String(row[spec.pk]), { json, pos: syncedPos(stored, rows, i) }];
          })
        )
      );
    }
    // Records are diffed with id added back; rebuild synced json in that shape.
    for (const spec of ENTITY_SPECS.filter((s) => s.container === "record")) {
      const map = st.synced.get(spec.key)!;
      for (const [id, entry] of map) {
        const parsed = JSON.parse(jsonText(entry.json)) as Row;
        const { [spec.pk]: _pk, ...rest } = parsed;
        void _pk;
        const shaped = { ...rest, [spec.pk]: id };
        map.set(id, { json: keepJson(JSON.stringify(shaped)), pos: 0 });
      }
    }
    st.db = db;
    g.kick = () => {
      // Mark dirty only. Persist ticks must not flush+NOTIFY; the user save
      // (flushPersistence default live:true) writes SQL and notifies others.
      st.dirtySince ??= Date.now();
      if (!isTouchKick() || persistGlobal().touched.size === 0) {
        st.diffAll = true;
        st.diffAllSeq += 1;
      }
    };
    await opts?.onHydrated?.();
    attachPromotedChildren();
    // First-empty seed may have touched tasks before projects; persist the
    // whole snapshot once with no LISTEN/NOTIFY.
    g.touched.clear();
    st.diffAll = true;
    await flushPersistence(null, { live: false });
    st.diffAll = false;
    if (db.kind === "pg") evictIdleSqlSot({ force: true });
    startTimer();
    return db;
  } finally {
    g.hydrationPending = false;
  }
}

export function persistenceDb(): Db | null {
  return syncState().db;
}

/**
 * What this worker holds of these collections, as their generations when it
 * last loaded or wrote them (`collection_generations`). Equal ids mean the
 * same rows, so a caller can tell a client its copy is still current without
 * building the data again. Null when that can't be said: not Postgres, a
 * collection not loaded here, or edits here not yet saved. Call it right
 * after reloadSqlCollections for the same keys.
 */
export function collectionsRevision(keys: Iterable<string>): string | null {
  const st = syncState();
  if (!st.db || st.db.kind !== "pg") return null;
  const wanted = new Set(keys);
  const specs = specsForKeys(wanted);
  const covered = new Set(specs.flatMap((spec) => specCollectionKeys(spec)));
  if ([...wanted].some((k) => !covered.has(k))) return null;
  const parts: string[] = [];
  for (const spec of specs) {
    if (!specHydrated(spec)) return null;
    if (specUnsaved(spec)) return null;
    const gen = st.loadedGen.get(spec.key);
    if (gen == null) return null;
    parts.push(`${spec.key}:${gen}`);
  }
  return parts.sort().join(",");
}

/** Replace RAM for the given SQL SoT collections from Postgres (other workers' writes). */
export async function reloadSqlCollections(
  keys: Set<string>,
  opts?: { force?: boolean; listen?: boolean }
) {
  const st = syncState();
  if (!st.db || st.db.kind !== "pg") return;
  const g = persistGlobal();
  // Unflushed RAM (create-from-import, rename, …) must not be replaced by a
  // stale SQL snapshot — that wiped the new project before flush and 404'd
  // the hard-nav on another of the 8 workers (audit could still land).
  let reloadKeys = keys;
  if (g.touched.size > 0) {
    if (opts?.listen) {
      const remaining = new Set([...keys].filter((k) => !g.touched.has(k)));
      if (remaining.size === 0) return;
      reloadKeys = remaining;
    } else {
      await flushPersistence(null);
    }
  }
  const onlyResident =
    reloadKeys.size > 0 &&
    [...reloadKeys].every((k) => SQL_SOT_RESIDENT_KEYS.has(k));
  // Idle LISTEN/NOTIFY must not materialise heavy SoT (RAM cap). A live
  // request (RSC / server action) must hydrate — layout may not re-run on
  // router.refresh(), and reading evicted [] blanks the portfolio.
  if (!onlyResident && !sqlSotContainersHydrated()) {
    if (opts?.listen) {
      if (shouldSkipListenReload()) return;
    } else {
      await ensureSqlSotHydrated();
    }
  }
  await reloadChanged(st.db, reloadKeys, { flush: !opts?.listen });
}
