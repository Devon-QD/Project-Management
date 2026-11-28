/**
 * Regenerate the table inventory from the persistence registry:
 *   node scripts/gen-db-tables-doc.mts > docs-out/database-tables.md
 */
import {
  ENTITY_SPECS,
  type EntitySpec,
} from "../src/lib/persistence/schema.ts";

const PG: Record<string, string> = {
  text: "text",
  int: "integer",
  bigint: "bigint",
  float: "double precision",
  bool: "boolean",
  date: "date",
  ts: "timestamptz",
  json: "jsonb",
};

/** Columns that reference another entity but are not DB-enforced FKs. */
const LOGICAL: [RegExp, string][] = [
  [
    /^(created_by|deleted_by|requested_by|decided_by|reviewed_by|uploaded_by|taken_by|assignee_id|author_id|actor_id|user_id)$/,
    "users.id",
  ],
  [/^(client_company_id|company_id|supplier_id)$/, "companies.id"],
  [/^(task_id|action_task_id|depends_on_task_id)$/, "tasks.id"],
  [/^cost_code_id$/, "cost_codes.id"],
  [/^po_id$/, "purchase_orders.id"],
  [/^(document_id)$/, "documents.id"],
  [/^linked_rfi_id$/, "rfis.id"],
  [/^punch_id$/, "punch_items.id"],
  [/^template_id$/, "inspection_templates.id / project_templates.id"],
  [/^project_id$/, "projects.id"],
  [/^parent_id$/, "tasks.id (self)"],
  [/^phase_id$/, "procurement_phases.id"],
  [/^entity_id$/, "polymorphic (entity_type, entity_id)"],
];

const DENORMALISED = new Set([
  "user_name",
  "assignee_name",
  "author_name",
  "role_name",
  "company_name",
]);

function logicalRef(spec: EntitySpec, col: string) {
  if (spec.fks?.some((f) => f.column === col)) return null;
  for (const [re, target] of LOGICAL) if (re.test(col)) return target;
  return null;
}

function status(spec: EntitySpec) {
  if (spec.key === "sequences" || spec.key === "seed_flags")
    return "new (replaces module counters / globalThis flags)";
  if (spec.reference) return "new (reference mirror of code constants)";
  return "migrated (was in-memory only)";
}

const out: string[] = [];
const push = (s = "") => out.push(s);

push("# PM-TU database tables");
push();
push(
  "Every PM-TU entity now lives in Postgres — embedded **PGlite** at `~/Projects/pm-tu/.data/pglite` by default, or the server at `DATABASE_URL` when set. The app keeps a synchronous in-process cache for speed, but each change is written through to these tables within about a second (immediately after each request) and reloaded from them on every restart. Demo data is seeded once per database, tracked in `seed_flags`, and never re-inserted."
);
push();
push(
  "Generated from `src/lib/persistence/schema.ts` by `scripts/gen-db-tables-doc.mts`."
);
push();
push("## Conventions");
push();
push(
  "- **Primary keys**: text UUIDs (`id`) unless noted. Map-backed tables use their natural key (`user_id`, `org_id`, `name`)."
);
push(
  "- **Child tables**: every array-valued field is a separate table keyed by `(parent_id, position)` (or `(parent_id, key)` for key/value maps), with an enforced FK `ON DELETE CASCADE` to the parent. That keeps repeating groups out of parent rows (1NF)."
);
push(
  "- **Enforced FKs** are `DEFERRABLE INITIALLY DEFERRED`. Columns marked *logical* reference another table but are not enforced, because the referenced row may live in another system (Supabase auth users) or be polymorphic."
);
push(
  "- **Every entity table** also has `sort_order integer` (preserves list order) and `extra jsonb` (holds any field added in code before a column exists, so nothing is ever dropped; it is normally NULL)."
);
push(
  "- **Deletes**: most entities soft-delete via `deleted_at`. Hard deletes remove the row and cascade to child tables."
);
push();
push("### Known 3NF exceptions (deliberate)");
push();
push("| Column(s) | Why kept |");
push("| --- | --- |");
push(
  "| `project_members.user_name`, `tasks.assignee_name`, `task_comments.author_name`, `users.role_name`, `company_compliance_docs.company_name`, `alert_deliveries.channel` | Display caches the UI reads without joins; admin renames update them (`renameUserDisplayNames*`). Source of truth is `users` / `roles` / `companies` / `alert_channels`. |"
);
push(
  "| `audit_log.actor_name/email/role`, `audit_log.before_data/after_data` | Audit rows are immutable historical snapshots and must not change when a user is renamed. |"
);
push(
  "| `offline_drafts.payload`, `email_messages.meta`, `domain_events.payload`, `saved_views.filters`, `audit_log.metadata` | Schemaless payloads by design (arbitrary event/draft bodies). |"
);
push();
push("## Summary");
push();
push("| Table | Module | Backed today by | Status |");
push("| --- | --- | --- | --- |");
push(
  "| `audit_log` | system | `src/lib/persistence/sync.ts` (all writes) | **new**: unified append-only audit |"
);
push(
  "| `persisted_collections` | system | `src/lib/persistence/sync.ts` | **new**: which collections are initialised |"
);
for (const s of ENTITY_SPECS) {
  push(`| \`${s.table}\` | ${s.module} | \`${s.source}\` | ${status(s)} |`);
  for (const c of s.children ?? []) {
    push(
      `| \`${c.table}\` | ${s.module} | \`${s.table}.${c.field}\` (repeating field) | new (normalised child table) |`
    );
  }
}
push();
push(
  `${ENTITY_SPECS.length + ENTITY_SPECS.reduce((n, s) => n + (s.children?.length ?? 0), 0) + 2} tables in total.`
);
push();

push("## audit_log (unified, append-only)");
push();
push(
  "One row per change, login, logout, permission denial or domain event across the whole app. A trigger blocks `UPDATE` and `DELETE`. Each row carries `prev_hash` and `hash`, a SHA-256 chain over canonical JSON, which **Settings → Audit** verifies."
);
push();
push("| Column | Type | Notes |");
push("| --- | --- | --- |");
const auditCols: [string, string, string][] = [
  ["id", "text PK", "uuid"],
  ["seq", "bigint identity UNIQUE", "total order"],
  ["occurred_at", "timestamptz NOT NULL", "indexed"],
  ["org_id", "text", ""],
  ["actor_id", "text", "*logical* → users.id; NULL = system; indexed"],
  [
    "actor_name / actor_email / actor_role",
    "text",
    "snapshot at time of event",
  ],
  [
    "source",
    "text NOT NULL",
    "`change` (row diff) · `action` (logAudit) · `auth` (login/logout/MFA) · `event` (domain event) · `system` (seed)",
  ],
  [
    "module",
    "text NOT NULL",
    "projects, tasks, procurement, field-control, admin, auth, …",
  ],
  [
    "action",
    "text NOT NULL",
    "e.g. `task.update`, `project.delete`, `auth.login_success`; indexed",
  ],
  ["event_key", "text", "domain event key when one fired"],
  ["entity_type / entity_id", "text", "polymorphic target; indexed"],
  ["entity_label", "text", "human label (project code + name, task title, …)"],
  ["project_id", "text", "*logical* → projects.id; indexed"],
  [
    "before_data / after_data",
    "jsonb",
    "changed fields only for updates; full row for create/delete; secrets redacted",
  ],
  ["changed_fields", "jsonb", "array of field names"],
  ["ip / user_agent / request_id", "text", "from the originating request"],
  [
    "session_id",
    "text",
    "*logical* → user_sessions.sid; which signed-in session performed the action; NULL when none was recorded",
  ],
  ["metadata", "jsonb", "auth geo/suspicious flags, verb, domain_event_id"],
  ["prev_hash / hash", "text", "SHA-256 chain"],
];
for (const [c, t, n] of auditCols) push(`| \`${c}\` | ${t} | ${n} |`);
push();
push(
  "All existing audit and event writes go through `audit_log`: every `logAudit()` call, `logAuthEvent()` (login, logout, MFA, lockout), `emitEvent()` (domain events) and `requirePermission()` denials. On top of those, every insert, update and delete of every non-bookkeeping table above is captured automatically as a `change` row with a field-level diff. When an explicit `logAudit` or event matches the same entity, it is merged into that row, which then carries the semantic action name."
);
push();

push("## Table details");
for (const s of ENTITY_SPECS) {
  push();
  push(`### \`${s.table}\``);
  push();
  push(
    `Entity **${s.entityType}** · module ${s.module} · backed by \`${s.source}\` · ${status(s)}.`
  );
  push();
  push("| Column | Type | Key / reference |");
  push("| --- | --- | --- |");
  for (const [col, t] of Object.entries(s.columns)) {
    const fk = s.fks?.find((f) => f.column === col);
    const refSpec = fk ? ENTITY_SPECS.find((x) => x.table === fk.ref) : null;
    const notes: string[] = [];
    if (col === s.pk) notes.push("**PK**");
    if (s.uniques?.some((u) => u.length === 1 && u[0] === col))
      notes.push("UNIQUE");
    if (fk)
      notes.push(
        `**FK** → \`${fk.ref}.${fk.refColumn ?? refSpec?.pk ?? "id"}\`${fk.onDelete ? ` ON DELETE ${fk.onDelete.toUpperCase()}` : ""}`
      );
    const logical = logicalRef(s, col);
    if (logical && col !== s.pk) notes.push(`*logical* → ${logical}`);
    if (DENORMALISED.has(col)) notes.push("display cache (see exceptions)");
    if (s.redact?.includes(col)) notes.push("redacted in audit");
    push(`| \`${col}\` | ${PG[t]} | ${notes.join(" · ")} |`);
  }
  push("| `sort_order` | integer | list order |");
  push("| `extra` | jsonb | overflow for unmapped fields |");
  for (const c of s.children ?? []) {
    push();
    if (c.kind === "scalar") {
      push(
        `Child \`${c.table}\` (from \`${c.field}[]\`): \`${c.parentColumn}\` **FK** → \`${s.table}.${s.pk}\` CASCADE, \`position\` integer, \`${c.valueColumn}\` ${PG[c.valueType]}${logicalRef(s, c.valueColumn) ? ` (*logical* → ${logicalRef(s, c.valueColumn)})` : ""}. PK (\`${c.parentColumn}\`, \`position\`).`
      );
    } else if (c.kind === "kv") {
      push(
        `Child \`${c.table}\` (from \`${c.field}\` map): \`${c.parentColumn}\` **FK** → \`${s.table}.${s.pk}\` CASCADE, \`${c.keyColumn}\` text, \`${c.valueColumn}\` text, \`position\` integer. PK (\`${c.parentColumn}\`, \`${c.keyColumn}\`).`
      );
    } else {
      const cols = Object.entries(c.columns)
        .map(([k, t]) => `\`${k}\` ${PG[t]}`)
        .join(", ");
      push(
        `Child \`${c.table}\` (from \`${c.field}[]\`): \`${c.parentColumn}\` **FK** → \`${s.table}.${s.pk}\` CASCADE, \`position\` integer, ${cols}, \`extra\` jsonb. PK (\`${c.parentColumn}\`, \`position\`).`
      );
    }
  }
}
push();
push("## Operations");
push();
push(
  "- **Backup**: `npm run db:backup` writes `backups/pm-tu-<timestamp>.json` (every table) and `.tar.gz` (PGlite data dir) and works while the server runs. With `DATABASE_URL` set it also runs `pg_dump` when installed."
);
push(
  "- **Restore**: stop the server, run `npm run db:restore -- backups/<file>.tar.gz`, then restart. The previous data dir is kept as `.data/pglite.pre-restore-*`."
);
push(
  "- **Backends**: `DATA_BACKEND=postgres` (default; `dual` is an alias) or `DATA_BACKEND=memory` (throwaway, re-seeds every start). `DATABASE_URL` switches PGlite to a real Postgres server, and the schema is created automatically at boot."
);
push(
  "- **Builds never touch data**: `npm run build` sets `PM_TU_PERSISTENCE=off`; `npm run dev` uses its own `.data-dev/`."
);
push();
process.stdout.write(out.join("\n"));
