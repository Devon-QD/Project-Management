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
import { publishLiveFromOps } from "@/lib/live/publish";
import { publishTalk, takeQueuedTalk } from "@/lib/live/talk";
import { topicFromCollection } from "@/lib/live/types";
import {
  attachPromotedChildren,
  isTouchKick,
  lockDemoSeedMode,
  persistGlobal,
  rehydrateContainersFromSnapshot,
  type PendingAudit,
  type PersistedContainer,
  type Row,
} from "@/lib/persistence/state";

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
  // Boot DDL / backfills may rewrite rows: every worker reloads once.
  await cx.exec(`UPDATE collection_generations SET gen = gen + 1`);
  await cx.exec(LIVE_EVENTS_DDL);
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

function assembleRow(
  spec: EntitySpec,
  row: Row,
  children: Map<string, Map<string, Row[]>>
): Row {
  const out: Row = {};
  for (const col of Object.keys(spec.columns)) out[col] = row[col] ?? null;
  const id = String(row[spec.pk]);
  for (const child of spec.children ?? []) {
    const list = children.get(child.table)?.get(id) ?? [];
    if (child.kind === "scalar") {
      out[child.field] = list.map((c) => c[child.valueColumn]);
    } else if (child.kind === "kv") {
      out[child.field] = Object.fromEntries(
        list.map((c) => [
          String(c[child.keyColumn]),
          c[child.valueColumn] ?? "",
        ])
      );
    } else {
      out[child.field] = list.map((c) => {
        const o: Row = {};
        for (const col of Object.keys(child.columns)) o[col] = c[col] ?? null;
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

async function bumpGenerations(tx: Queryable, specKeys: string[]) {
  const out = new Map<string, number>();
  for (const key of [...new Set(specKeys)].sort()) {
    const res = await tx.query<{ gen: string | number }>(
      `INSERT INTO collection_generations (key, gen) VALUES ($1, 1)
       ON CONFLICT (key) DO UPDATE SET gen = collection_generations.gen + 1
       RETURNING gen`,
      [key]
    );
    out.set(key, Number(res.rows[0]?.gen ?? 0));
  }
  return out;
}

/**
 * After our own commit: if nobody else wrote since our load (gen moved by
 * exactly one), RAM still equals Postgres. Otherwise forget the gen so the
 * next request reloads that collection.
 */
function noteOwnWrite(bumped: Map<string, number>) {
  const st = syncState();
  for (const [key, gen] of bumped) {
    if (st.loadedGen.get(key) === gen - 1) st.loadedGen.set(key, gen);
    else st.loadedGen.delete(key);
  }
}

function specHydrated(spec: EntitySpec) {
  const g = persistGlobal();
  return specCollectionKeys(spec).every((k) => !g.sotEvicted.has(k));
}

/**
 * Reload only the requested collections whose generation changed (or that
 * this worker evicted). Returns the number of specs reloaded.
 */
async function reloadChanged(db: Db, keys: Set<string>): Promise<number> {
  const st = syncState();
  const specs = specsForKeys(keys);
  const gens = await readGenerations(
    db,
    specs.map((s) => s.key)
  );
  const g = persistGlobal();
  const stale = specs.filter(
    (spec) =>
      // Never replace a collection holding unsaved edits with the SQL copy.
      // A concurrent request's reload used to wipe a just-created import
      // project + tasks before its flush; only the calendar / baseline / batch
      // rows were then written and quarantined as FK orphans.
      specHydrated(spec) &&
      specCollectionKeys(spec).some((k) => g.touched.has(k))
        ? false
        : !specHydrated(spec) ||
          !st.loadedGen.has(spec.key) ||
          st.loadedGen.get(spec.key) !== (gens.get(spec.key) ?? 0)
  );
  if (!stale.length) return 0;
  const reloadKeys = new Set(stale.flatMap((spec) => specCollectionKeys(spec)));
  const snapshot = await loadSnapshot(db, reloadKeys);
  applyLoadedSnapshot(snapshot, reloadKeys);
  for (const spec of stale) st.loadedGen.set(spec.key, gens.get(spec.key) ?? 0);
  return stale.length;
}

let staleCheck: Promise<number> | null = null;
let staleCheckedAt = 0;
const STALE_CHECK_MIN_MS = 300;

/**
 * Bring every collection this worker holds in RAM up to date with other
 * workers' commits: one small query on collection_generations, then reload
 * only what changed. Non-SoT collections (contracts, directory, settings…)
 * were previously loaded once at boot and never refreshed on other workers.
 */
export async function refreshStaleCollections(): Promise<number> {
  const st = syncState();
  const db = st.db;
  if (!db || db.kind !== "pg") return 0;
  if (staleCheck) return staleCheck;
  if (Date.now() - staleCheckedAt < STALE_CHECK_MIN_MS) return 0;
  staleCheck = (async () => {
    const g = persistGlobal();
    const held = new Set<string>();
    for (const spec of ENTITY_SPECS) {
      if (!specHydrated(spec)) continue;
      // Unflushed local edits must not be replaced by the DB copy.
      if (specCollectionKeys(spec).some((k) => g.touched.has(k))) continue;
      // A missing loadedGen (concurrent write raced ours) means "stale":
      // reloadChanged reloads it and records the current generation.
      for (const k of specCollectionKeys(spec)) held.add(k);
    }
    if (!held.size) return 0;
    return reloadChanged(db, held);
  })();
  try {
    return await staleCheck;
  } catch (err) {
    console.warn("[persistence] stale check failed:", (err as Error).message);
    return 0;
  } finally {
    staleCheck = null;
    staleCheckedAt = Date.now();
  }
}

async function loadSnapshot(db: Db, only?: Set<string>) {
  const snapshot = new Map<string, Row[]>();
  const specs = ENTITY_SPECS.filter((spec) => !only || specInKeys(spec, only));
  type Job = { key: string; sql: string };
  const jobs: Job[] = [];
  for (const spec of specs) {
    jobs.push({
      key: `p:${spec.table}`,
      sql: `SELECT * FROM ${q(spec.table)} ORDER BY sort_order, ${q(spec.pk)}`,
    });
    for (const child of spec.children ?? []) {
      jobs.push({
        key: `c:${child.table}`,
        sql: `SELECT * FROM ${q(child.table)} ORDER BY ${q(child.parentColumn)}, position`,
      });
    }
  }
  const rowsByKey = new Map<string, Row[]>();
  await mapPool(jobs, SNAPSHOT_QUERY_CONCURRENCY, async (job) => {
    const res = await db.query<Row>(job.sql);
    rowsByKey.set(job.key, res.rows);
    return undefined;
  });
  for (const spec of specs) {
    const parents = rowsByKey.get(`p:${spec.table}`) ?? [];
    const children = new Map<string, Map<string, Row[]>>();
    for (const child of spec.children ?? []) {
      const rows = rowsByKey.get(`c:${child.table}`) ?? [];
      const byParent = new Map<string, Row[]>();
      for (const r of rows) {
        const key = String(r[child.parentColumn]);
        const list = byParent.get(key) ?? [];
        list.push(r);
        byParent.set(key, list);
      }
      children.set(child.table, byParent);
    }
    snapshot.set(
      spec.key,
      parents.map((p) => assembleRow(spec, p, children))
    );
    for (const child of spec.children ?? []) {
      if (!child.collectionKey) continue;
      const byParent = children.get(child.table) ?? new Map<string, Row[]>();
      const rows: Row[] = [];
      for (const [parentId, list] of byParent) {
        for (const c of list) {
          if (child.kind === "scalar") {
            rows.push({
              [child.parentColumn]: parentId,
              [child.valueColumn]: c[child.valueColumn],
            });
          } else if (child.kind === "kv") {
            rows.push({
              [child.parentColumn]: parentId,
              [child.keyColumn]: c[child.keyColumn],
              [child.valueColumn]: c[child.valueColumn] ?? "",
            });
          } else {
            const o: Row = { [child.parentColumn]: parentId };
            for (const col of Object.keys(child.columns)) o[col] = c[col] ?? null;
            if (c.extra && typeof c.extra === "object") Object.assign(o, c.extra);
            rows.push(o);
          }
        }
      }
      snapshot.set(child.collectionKey, rows);
    }
  }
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

type Synced = { json: string; pos: number };

export type FlushPersistenceOpts = {
  /**
   * When false, write SQL but do not LISTEN/NOTIFY. Persist ticks, boot, and
   * request `after()` use this so idle diffs never look like a user save.
   * Default true: explicit action flushes notify other sessions.
   */
  live?: boolean;
};

type SyncState = {
  db: Db | null;
  /** Last DB-confirmed version of each record per collection key. */
  synced: Map<string, Map<string, Synced>>;
  running: Promise<void> | null;
  again: boolean;
  inFlight: number;
  dirtySince: number | null;
  failures: Map<string, string>;
  timer: NodeJS.Timeout | null;
  lastOkAt: number | null;
  lastErrorAt: number | null;
  /** Skip duplicate SoT reloads in the same request after preparePgRequest. */
  sotFreshUntil: number;
  /** Last ensure/request activity — idle workers drop heavy SQL SoT after this. */
  lastActiveAt: number;
  /** OR-ed across chained flushes so a user save still notifies if a tick is in flight. */
  publishLive: boolean;
  /** kick() without touch() — persist the whole RAM diff once, not on idle ticks. */
  diffAll: boolean;
  /**
   * collection_generations value (per entity spec key) this worker's RAM
   * matches. A reload is skipped when Postgres still has the same value.
   */
  loadedGen: Map<string, number>;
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
      dirtySince: null,
      failures: new Map(),
      timer: null,
      lastOkAt: null,
      lastErrorAt: null,
      sotFreshUntil: 0,
      lastActiveAt: 0,
      publishLive: false,
      diffAll: false,
      loadedGen: new Map(),
    };
  }
  if (!g[SYNC_KEY]!.loadedGen) g[SYNC_KEY]!.loadedGen = new Map();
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
  return JSON.parse(old.json) as Row;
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
  st.failures.delete(`${op.spec.key}:${op.id}`);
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
  const updates = allCols
    .filter((c) => c !== spec.pk)
    .map((c) => `${q(c)} = EXCLUDED.${q(c)}`);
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
      } else if (old.json !== json) {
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
          prev.set(id, { json, pos });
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
  else map.set(op.id, { json: op.json, pos: op.pos });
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

function clearFlushedTouched(keys: Iterable<string>) {
  const g = persistGlobal();
  for (const key of keys) g.touched.delete(key);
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

async function runSync(actor: RequestActor | null) {
  const st = syncState();
  const db = st.db;
  if (!db) return;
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
    await runSyncInner(actor, st, db, sendTalk);
  } finally {
    await sendTalk();
  }
}

async function runSyncInner(
  actor: RequestActor | null,
  st: ReturnType<typeof syncState>,
  db: Db,
  sendTalk: () => Promise<void>
) {
  const g = persistGlobal();
  const touchedSnapshot = [...g.touched];
  // Drop RAM orphans before diffing so FK poison never enters the batch.
  pruneOrphanTaskChildren();
  const { ops: rawOps, seeded } = computeOps();
  const ops = orderOpsForForeignKeys(rawOps);
  const annotations = g.pendingAudit.splice(0, g.pendingAudit.length);
  if (!ops.length && !annotations.length && !seeded.length) {
    clearFlushedTouched(touchedSnapshot);
    if (!g.touched.size && !g.pendingAudit.length) {
      st.dirtySince = null;
      st.diffAll = false;
    }
    return;
  }
  const audit = buildAuditRows(ops, annotations, actor);
  try {
    let bumped = new Map<string, number>();
    await db.transaction(async (tx) => {
      for (const op of ops) await applyOp(tx, op);
      bumped = await bumpGenerations(tx, ops.map((o) => o.spec.key));
      const claimed = await markInitialized(tx, seeded);
      // Last: holds the audit chain lock until COMMIT.
      await appendAuditRows(tx, withSeedAuditRows(audit, claimed));
    }, { orgId: actor?.org_id });
    noteOwnWrite(bumped);
    for (const op of ops) {
      markSynced(op);
      st.failures.delete(`${op.spec.key}:${op.id}`);
    }
    clearFlushedTouched([...ops.map((o) => o.spec.key), ...seeded]);
    if (!g.touched.size && !g.pendingAudit.length) {
      st.dirtySince = null;
      st.diffAll = false;
    }
    st.lastOkAt = Date.now();
    // Before live_events: that path takes a cluster lock and may coalesce.
    await sendTalk();
    if (liveOpsShouldNotify(ops, st.publishLive)) {
      await publishLiveFromOps(ops, actor?.actor_id ?? null).catch((pubErr) =>
        console.warn("[live] publish failed:", (pubErr as Error).message)
      );
    }
  } catch (err) {
    st.lastErrorAt = Date.now();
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
              bumped = await bumpGenerations(tx, [op.spec.key]);
            },
            { orgId: actor?.org_id }
          );
          noteOwnWrite(bumped);
          markSynced(op);
          resolvedIds.add(op.id);
          writtenIds.add(op.id);
          st.failures.delete(`${op.spec.key}:${op.id}`);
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
    else if (!g.touched.size && !g.pendingAudit.length) {
      st.dirtySince = null;
      st.diffAll = false;
    }
    await sendTalk();
    const writtenOps = ops.filter((o) => writtenIds.has(o.id));
    clearFlushedTouched([
      ...writtenOps.map((o) => o.spec.key),
      ...ops
        .filter((o) => resolvedIds.has(o.id) && !writtenIds.has(o.id))
        .map((o) => o.spec.key),
    ]);
    // Re-clear child touches resolved by quarantine.
    for (const key of TASK_CHILD_KEYS) {
      if (![...st.failures.keys()].some((k) => k.startsWith(`${key}:`))) {
        g.touched.delete(key);
      }
    }
    if (liveOpsShouldNotify(writtenOps, st.publishLive)) {
      await publishLiveFromOps(writtenOps, actor?.actor_id ?? null).catch(
        (pubErr) =>
          console.warn("[live] publish failed:", (pubErr as Error).message)
      );
    }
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
  if (st.running) st.again = true;
  const prev = st.running ?? Promise.resolve();
  const mine = prev
    .catch(() => undefined)
    .then(async () => {
      do {
        st.again = false;
        await runSync(actor);
      } while (st.again);
      st.publishLive = false;
    })
    .catch((err) => {
      st.lastErrorAt = Date.now();
      throw err;
    });
  const wrapped = mine.finally(() => {
    if (st.running === wrapped) st.running = null;
  });
  st.running = wrapped;
  await mine;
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
    if (st.inFlight > 0) return false;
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
  }
  st.sotFreshUntil = 0;
  return true;
}

function applyLoadedSnapshot(snapshot: Map<string, Row[]>, keys?: Set<string>) {
  const g = persistGlobal();
  if (!g.snapshot) g.snapshot = snapshot;
  else {
    for (const [key, rows] of snapshot) g.snapshot.set(key, rows);
  }
  rehydrateContainersFromSnapshot(keys);
  attachPromotedChildren();
  rebuildSynced(keys);
}

function rebuildSynced(keys?: Set<string>) {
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
    const map = new Map<string, Synced>();
    rows.forEach((row, i) => {
      let shaped = row;
      if (spec.container === "record") {
        const { [spec.pk]: _pk, ...rest } = row;
        void _pk;
        shaped = { ...rest, [spec.pk]: String(row[spec.pk]) };
      }
      const json = JSON.stringify(shaped);
      map.set(String(row[spec.pk]), {
        json,
        pos: spec.container === "record" ? 0 : i,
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
  st.sotFreshUntil = Date.now() + 250;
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
  st.sotFreshUntil = Date.now() + 250;
}

export function requestStarted() {
  const st = syncState();
  st.inFlight += 1;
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
    const snapshot = await loadSnapshot(db);
    for (const spec of ENTITY_SPECS) {
      st.loadedGen.set(spec.key, bootGens.get(spec.key) ?? 0);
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
    for (const spec of ENTITY_SPECS) {
      const rows = snapshot.get(spec.key) ?? [];
      st.synced.set(
        spec.key,
        new Map(
          rows.map((row, i) => {
            const json = JSON.stringify(row);
            return [String(row[spec.pk]), { json, pos: i }];
          })
        )
      );
    }
    // Records are diffed with id added back; rebuild synced json in that shape.
    for (const spec of ENTITY_SPECS.filter((s) => s.container === "record")) {
      const map = st.synced.get(spec.key)!;
      for (const [id, entry] of map) {
        const parsed = JSON.parse(entry.json) as Row;
        const { [spec.pk]: _pk, ...rest } = parsed;
        void _pk;
        const shaped = { ...rest, [spec.pk]: id };
        map.set(id, { json: JSON.stringify(shaped), pos: 0 });
      }
    }
    st.db = db;
    g.kick = () => {
      // Mark dirty only. Persist ticks must not flush+NOTIFY; the user save
      // (flushPersistence default live:true) writes SQL and notifies others.
      st.dirtySince ??= Date.now();
      if (!isTouchKick() || persistGlobal().touched.size === 0) st.diffAll = true;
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
  if (
    !opts?.force &&
    Date.now() < st.sotFreshUntil &&
    [...reloadKeys].every((k) => SQL_SOT_KEYS.has(k))
  ) {
    return;
  }
  await reloadChanged(st.db, reloadKeys);
  st.sotFreshUntil = Date.now() + 250;
}
