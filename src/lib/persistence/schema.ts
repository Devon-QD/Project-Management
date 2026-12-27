import { CONTRACT_ENTITY_SPECS } from "@/lib/persistence/contract-entity-specs";

/**
 * Declarative table registry for every EdgeProjects entity.
 *
 * Each in-memory collection (array / map / singleton record) maps to one
 * table. Array-valued fields map to child tables so rows stay in 3NF.
 * `extra` (jsonb) on every entity table holds any field the code adds
 * before a column exists for it, so no field is ever silently dropped.
 *
 * Multi-view analytics (Board / Gantt / Workload / Roadmap): UX reference is
 * Monday.com Work OS (same items across views) + Linear-like density for
 * status / critical path. Effort estimates are hours only (no story points).
 * See `task_status_events`, `tasks.estimate_hours`, `users.weekly_capacity_hours`,
 * and `roadmap_horizon` / `target_quarter` on projects + tasks.
 */

export type ColType =
  "text" | "int" | "bigint" | "float" | "bool" | "date" | "ts" | "json";

export type ForeignKey = {
  column: string;
  ref: string;
  refColumn?: string;
  onDelete?: "cascade" | "set null";
};

export type ChildSpec =
  | {
      kind: "scalar";
      field: string;
      table: string;
      parentColumn: string;
      valueColumn: string;
      valueType: ColType;
      fk?: Omit<ForeignKey, "column"> & { column?: string };
      /**
       * Sibling persistentArray key. Parent[field] is a read-model cache only;
       * the write model lives in that collection and maps to this child table.
       */
      collectionKey?: string;
    }
  | {
      kind: "kv";
      field: string;
      table: string;
      parentColumn: string;
      keyColumn: string;
      valueColumn: string;
      collectionKey?: string;
    }
  | {
      kind: "object";
      field: string;
      table: string;
      parentColumn: string;
      columns: Record<string, ColType>;
      fks?: ForeignKey[];
      collectionKey?: string;
    };

export type Container = "array" | "map" | "record";

export type EntitySpec = {
  /** Registry key passed to persistentArray / persistentMap / persistentRecord. */
  key: string;
  table: string;
  module: string;
  entityType: string;
  container: Container;
  pk: string;
  columns: Record<string, ColType>;
  children?: ChildSpec[];
  /** Read-model fields stored in sibling/join tables, never extra jsonb. */
  cacheFields?: string[];
  fks?: ForeignKey[];
  uniques?: string[][];
  /** Map key derived from a row when hydrating a Map container. */
  mapKey?: (row: Record<string, unknown>) => string;
  /** Code-defined reference data: code wins on every boot, DB mirrors it. */
  reference?: boolean;
  /**
   * Lookup rows that persist org edits (roles) but must not count as “live
   * project data” for demo-seed mode.
   */
  lookup?: boolean;
  /** Bookkeeping rows (sequences, flags, outbox) are not written to audit_log. */
  noAudit?: boolean;
  /** Field values replaced by "[redacted]" in audit before/after. */
  redact?: string[];
  label?: (row: Record<string, unknown>) => string | null;
  projectField?: string;
  /** Which store module backs it today (for docs/database-tables.md). */
  source: string;
};

const s = (v: unknown) => (typeof v === "string" && v ? v : null);

export const ENTITY_SPECS: EntitySpec[] = [
  // ---------------- reference data (code-defined, mirrored) ----------------
  {
    key: "roles",
    table: "roles",
    module: "admin",
    entityType: "role",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      name: "text",
      description: "text",
      system_key: "text",
      is_system: "bool",
      default_scope: "text",
    },
    lookup: true,
    source: "src/modules/users/roles-store.ts",
  },
  {
    key: "role_permissions",
    table: "role_permissions",
    module: "admin",
    entityType: "role_permission",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      role_id: "text",
      permission_key: "text",
      scope: "text",
      max_amount_base: "float",
    },
    fks: [{ column: "role_id", ref: "roles", onDelete: "cascade" }],
    lookup: true,
    source: "src/modules/users/roles-store.ts",
  },
  {
    key: "project_templates",
    table: "project_templates",
    module: "projects",
    entityType: "project_template",
    container: "array",
    pk: "id",
    columns: { id: "text", org_id: "text", name: "text", description: "text" },
    children: [
      {
        kind: "object",
        field: "default_tasks",
        table: "project_template_tasks",
        parentColumn: "template_id",
        columns: { title: "text", duration_days: "float" },
      },
    ],
    reference: true,
    noAudit: true,
    source: "src/modules/projects/store.ts (TEMPLATES)",
  },
  {
    /**
     * Custom field definitions (1.22: formula fields and graphic
     * indicators). Org edits persist and are audited; before 1.22 the rows
     * were code-defined reference data. Values stay in
     * project_custom_field_values / task_custom_field_values by `key`;
     * formula fields store none (worked out when a page loads).
     */
    key: "custom_field_defs",
    table: "custom_field_defs",
    module: "projects",
    entityType: "custom_field_def",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      key: "text",
      label: "text",
      /** text | number | cost | date | flag | list (a formula's result type when `formula` is set). */
      field_type: "text",
      /** project | task; null (rows from before 1.22) = project. */
      scope: "text",
      /** Microsoft Project formula syntax (lib/formula); null = a field people type in. */
      formula: "text",
      /** { rules: [{ op, value, icon }], otherwise, show_value } (lib/formula/indicators.ts). */
      indicators: "json",
      /** List fields: the choices, in order. */
      options: "json",
      /** Summary tasks: sum | max | min | average; null = own value. */
      rollup: "text",
      decimals: "int",
    },
    // Lookup rows: org edits persist, but they are not "live project data".
    lookup: true,
    label: (r) => s(r.label),
    source: "src/modules/custom-fields/store.ts",
  },
  {
    key: "saved_views",
    table: "saved_views",
    module: "projects",
    entityType: "saved_view",
    container: "array",
    pk: "id",
    columns: { id: "text", name: "text", filters: "json" },
    reference: true,
    noAudit: true,
    source: "src/modules/projects/store.ts (savedViews)",
  },
  {
    key: "inspection_templates",
    table: "inspection_templates",
    module: "field-control",
    entityType: "inspection_template",
    container: "array",
    pk: "id",
    columns: { id: "text", name: "text" },
    children: [
      {
        kind: "scalar",
        field: "items",
        table: "inspection_template_items",
        parentColumn: "template_id",
        valueColumn: "item",
        valueType: "text",
      },
    ],
    reference: true,
    noAudit: true,
    source: "src/modules/field-control/store.ts (INSPECTION_TEMPLATES)",
  },
  {
    key: "procurement_phases",
    table: "procurement_phases",
    module: "procurement",
    entityType: "procurement_phase",
    container: "array",
    pk: "id",
    columns: { id: "text", name: "text", summary: "text" },
    children: [
      {
        kind: "object",
        field: "steps",
        table: "procurement_phase_steps",
        parentColumn: "phase_id",
        columns: {
          key: "text",
          label: "text",
          defaultWorkingDays: "float",
          notes: "text",
        },
      },
    ],
    reference: true,
    noAudit: true,
    source: "src/modules/procurement/packages/phases.ts (PROCUREMENT_PHASES)",
  },
  {
    key: "notification_rules",
    table: "notification_rules",
    module: "notifications",
    entityType: "notification_rule",
    container: "array",
    pk: "event_key",
    columns: {
      event_key: "text",
      priority: "text",
      mandatory: "bool",
      batchable: "bool",
    },
    children: [
      {
        kind: "scalar",
        field: "channels",
        table: "notification_rule_channels",
        parentColumn: "event_key",
        valueColumn: "channel",
        valueType: "text",
      },
    ],
    reference: true,
    noAudit: true,
    source: "src/modules/notifications/rules.ts (DEFAULT_RULES)",
  },
  {
    key: "bi_views",
    table: "bi_views",
    module: "extend",
    entityType: "bi_view",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      name: "text",
      sql_hint: "text",
      description: "text",
    },
    reference: true,
    noAudit: true,
    source: "src/modules/extend/store.ts (BI_VIEWS)",
  },

  // ---------------- users / auth ----------------
  {
    key: "users",
    table: "users",
    module: "admin",
    entityType: "user",
    container: "map",
    pk: "id",
    mapKey: (r) => String(r.email).toLowerCase(),
    columns: {
      id: "text",
      org_id: "text",
      email: "text",
      password_hash: "text",
      full_name: "text",
      role_id: "text",
      role_name: "text",
      status: "text",
      mfa_required: "bool",
      mfa_secret: "text",
      failed_login_count: "int",
      locked_until: "bigint",
      must_change_password: "bool",
      /** Workload view: hours/week; default 40 in SQL. */
      weekly_capacity_hours: "float",
    },
    children: [
      {
        kind: "scalar",
        field: "role_ids",
        table: "user_roles",
        parentColumn: "user_id",
        valueColumn: "role_id",
        valueType: "text",
        fk: { ref: "roles", onDelete: "cascade" },
      },
      {
        kind: "scalar",
        field: "role_names",
        table: "user_role_names",
        parentColumn: "user_id",
        valueColumn: "role_name",
        valueType: "text",
      },
    ],
    uniques: [["email"]],
    fks: [{ column: "role_id", ref: "roles" }],
    redact: ["password_hash", "mfa_secret"],
    label: (r) => s(r.full_name) ?? s(r.email),
    source: "src/lib/auth/local-users.ts (runtimeUsers)",
  },
  {
    key: "user_notification_prefs",
    table: "user_notification_prefs",
    module: "notifications",
    entityType: "notification_prefs",
    container: "map",
    pk: "user_id",
    mapKey: (r) => String(r.user_id),
    columns: {
      user_id: "text",
      email_enabled: "bool",
      quiet_hours_start: "text",
      quiet_hours_end: "text",
      digest: "text",
      // Digest email (1.54.0): when the last one went out.
      last_digest_at: "ts",
    },
    children: [
      {
        kind: "scalar",
        field: "muted_events",
        table: "user_notification_muted_events",
        parentColumn: "user_id",
        valueColumn: "event_key",
        valueType: "text",
      },
    ],
    source: "src/modules/notifications/rules.ts (prefs)",
  },

  // ---------------- directory ----------------
  {
    key: "companies",
    table: "companies",
    module: "directory",
    entityType: "company",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      name: "text",
      trading_name: "text",
      company_type: "text",
      email: "text",
      phone: "text",
      city: "text",
      country: "text",
      notes: "text",
      deleted_at: "ts",
      deleted_by: "text",
      version: "int",
    },
    label: (r) => s(r.name),
    source: "src/modules/directory/store.ts (companies)",
  },
  {
    key: "contacts",
    table: "contacts",
    module: "directory",
    entityType: "contact",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      company_id: "text",
      full_name: "text",
      email: "text",
      phone: "text",
      job_title: "text",
      is_primary: "bool",
      deleted_at: "ts",
      deleted_by: "text",
      version: "int",
    },
    fks: [{ column: "company_id", ref: "companies", onDelete: "cascade" }],
    label: (r) => s(r.full_name),
    source: "src/modules/directory/store.ts (contacts)",
  },

  // ---------------- projects / tasks ----------------
  {
    key: "projects",
    table: "projects",
    module: "projects",
    entityType: "project",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      code: "text",
      name: "text",
      description: "text",
      status: "text",
      client_company_id: "text",
      template_id: "text",
      start_date: "date",
      end_date: "date",
      health: "text",
      procurement_enabled: "bool",
      procurement_on_schedule: "bool",
      auto_wbs_numbering: "bool",
      procurement_hub_archived_at: "ts",
      completed_at: "ts",
      completion_snapshot: "json",
      site_address: "text",
      site_lat: "float",
      site_lng: "float",
      /** Roadmap view: now | next | later | null. */
      roadmap_horizon: "text",
      target_quarter: "text",
      /**
       * Scheduling mode for tasks created on this project (1.23):
       * manual | auto; null reads as manual.
       */
      default_schedule_mode: "text",
      /**
       * Part-day scheduling (1.25): task times and hour durations and lags
       * are offered in the task panel. Off by default; an import that
       * carries times turns it on.
       */
      part_day_scheduling: "bool",
      /** Status date (1.35): progress is measured to it; null = today. */
      status_date: "date",
      /**
       * Who keeps progress on schedule updates (1.49.0): file | app; null =
       * not chosen yet (the import asks).
       */
      import_progress_from: "text",
      created_by: "text",
      version: "int",
      deleted_at: "ts",
    },
    children: [
      {
        kind: "kv",
        field: "custom_fields",
        table: "project_custom_field_values",
        parentColumn: "project_id",
        keyColumn: "field_key",
        valueColumn: "value",
      },
    ],
    fks: [
      { column: "template_id", ref: "project_templates", onDelete: "set null" },
      { column: "client_company_id", ref: "companies", onDelete: "set null" },
    ],
    label: (r) => [s(r.code), s(r.name)].filter(Boolean).join(" · ") || null,
    projectField: "id",
    source: "src/modules/projects/store.ts (projectsMemory.projects)",
  },
  {
    key: "project_members",
    table: "project_members",
    module: "projects",
    entityType: "project_member",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      user_id: "text",
      user_name: "text",
      project_role: "text",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.user_name),
    projectField: "project_id",
    source: "src/modules/projects/store.ts (projectsMemory.members)",
  },
  {
    key: "tasks",
    table: "tasks",
    module: "tasks",
    entityType: "task",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      title: "text",
      description: "text",
      status: "text",
      priority: "text",
      at_risk: "bool",
      assignee_id: "text",
      assignee_name: "text",
      start_date: "date",
      end_date: "date",
      baseline_start: "date",
      baseline_due: "date",
      ball_in_court_id: "text",
      ball_in_court_name: "text",
      date_locked: "bool",
      task_type: "text",
      contract_id: "text",
      clause_ref_id: "text",
      source_type: "text",
      source_id: "text",
      import_uid: "text",
      contract_deadline_id: "text",
      is_time_bar: "bool",
      owner_role_key: "text",
      approver_role_key: "text",
      template_id: "text",
      auto_generated: "bool",
      waived_at: "ts",
      waived_reason: "text",
      overdue_flag_reason: "text",
      overdue_flagged_by: "text",
      overdue_flagged_by_name: "text",
      overdue_flagged_at: "ts",
      progress: "float",
      qty_planned: "float",
      qty_measured: "float",
      qty_unit: "text",
      parent_id: "text",
      wbs_code: "text",
      milestone: "bool",
      calendar_id: "text",
      constraint_type: "text",
      constraint_date: "date",
      /**
       * Project-style deadline (1.15): never moves the task, only caps its
       * late finish so float goes negative when it would finish after it.
       */
      deadline: "date",
      /**
       * Recurring tasks (release E): the series this task belongs to. Set on
       * the recurring summary (occurrence_index null) and on each occurrence.
       */
      recurrence_id: "text",
      /** 1-based number of an occurrence in its series; null on the summary. */
      occurrence_index: "int",
      cost_amount: "float",
      actual_start: "date",
      actual_finish: "date",
      /** Workload / capacity: hours only (no story points). */
      estimate_hours: "float",
      /**
       * Effort-driven scheduling (lib/schedule/effort.ts). Not `task_type`,
       * which contracts use for certificate / contract_action rows.
       * fixed_duration | fixed_units | fixed_work; null reads as fixed_duration.
       */
      effort_type: "text",
      effort_driven: "bool",
      /** Total planned work in hours (sum of schedule_assignments.work_hours). */
      work_hours: "float",
      /** Quantity per working day at 100% crew (drives duration from qty_planned). */
      production_rate: "float",
      /** Budget cost code for this task's schedule cost when its resources have none. */
      cost_code_id: "text",
      /** Roadmap view (milestones/summaries): now | next | later | null. */
      roadmap_horizon: "text",
      target_quarter: "text",
      /**
       * Automatic scheduling (1.23, lib/schedule/auto-schedule.ts):
       * manual | auto; null reads as manual, so rows from before stay put.
       */
      schedule_mode: "text",
      /** Working days an automatic task waits after its early start (levelling). */
      leveling_delay: "float",
      /** Project's Priority, 0–1000 (1.41); null = from priority. 1000 = do not level. */
      level_priority: "int",
      /** Project's Active = No (1.45): kept in the plan, out of CPM, cost and load. */
      inactive: "bool",
      /** An elapsed duration (1.36): the task is on the Elapsed calendar and shows "ed". */
      elapsed_duration: "bool",
      /**
       * Part-day dates (1.25, lib/schedule/part-day.ts): the clock time
       * ("HH:MM") a task starts and finishes. Null = the start (or end) of
       * its calendar's working day, so every task from before is whole days.
       */
      start_time: "text",
      end_time: "text",
      actual_start_time: "text",
      actual_finish_time: "text",
      version: "int",
      deleted_at: "ts",
      updated_at: "ts",
    },
    children: [
      {
        kind: "object",
        field: "dependencies",
        table: "task_dependencies",
        parentColumn: "task_id",
        columns: {
          id: "text",
          depends_on_task_id: "text",
          type: "text",
          lag_days: "int",
          /**
           * Hour lags (1.25): lag_unit "h" means the lag was given in
           * working hours, kept exactly in lag_hours; lag_days then holds
           * the nearest whole days for older readers. Null / "d" = days.
           */
          lag_unit: "text",
          lag_hours: "float",
        },
        fks: [
          {
            column: "depends_on_task_id",
            ref: "tasks",
            onDelete: "cascade",
          },
        ],
        collectionKey: "task_dependencies",
      },
      {
        kind: "object",
        field: "checklist",
        table: "task_checklist_items",
        parentColumn: "task_id",
        columns: { id: "text", text: "text", done: "bool" },
        collectionKey: "task_checklist_items",
      },
      {
        kind: "kv",
        field: "custom_fields",
        table: "task_custom_field_values",
        parentColumn: "task_id",
        keyColumn: "field_key",
        valueColumn: "value",
      },
    ],
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "parent_id", ref: "tasks", onDelete: "set null" },
      {
        column: "calendar_id",
        ref: "schedule_calendars",
        onDelete: "set null",
      },
      { column: "assignee_id", ref: "users", onDelete: "set null" },
      { column: "ball_in_court_id", ref: "users", onDelete: "set null" },
      { column: "cost_code_id", ref: "cost_codes", onDelete: "set null" },
      { column: "recurrence_id", ref: "task_recurrences", onDelete: "set null" },
    ],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/tasks/store.ts (tasksMemory.tasks)",
  },
  {
    /**
     * A recurring task's pattern (release E). The series is a summary task
     * (`summary_task_id`) whose subtasks are its occurrences, each a normal
     * task with `tasks.recurrence_id` and `tasks.occurrence_index`.
     * lib/schedule/recurrence.ts turns the pattern into dates.
     */
    key: "task_recurrences",
    table: "task_recurrences",
    module: "tasks",
    entityType: "task_recurrence",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      summary_task_id: "text",
      /** daily | weekly | monthly */
      frequency: "text",
      /** Every K days / weeks / months. */
      interval: "int",
      /** Daily: count working days instead of calendar days. */
      workdays_only: "bool",
      /** Weekly: Microsoft Project weekday bits (Sunday = 1 … Saturday = 64). */
      weekdays: "int",
      /** Monthly: day (day N) | nth ("2nd Tuesday"). */
      monthly_mode: "text",
      month_day: "int",
      /** 1–5, or -1 = last. */
      month_nth: "int",
      /** 0 = Sunday … 6 = Saturday. */
      month_weekday: "int",
      start_date: "date",
      /** count (ends after N occurrences) | until (ends by a date). */
      end_mode: "text",
      occurrence_count: "int",
      end_date: "date",
      /** Working days each occurrence lasts. */
      duration_days: "int",
      /** A date on a non-working day: next (next working day) | skip. */
      non_working: "text",
      version: "int",
      created_by: "text",
      created_by_name: "text",
      created_at: "ts",
      updated_by: "text",
      updated_by_name: "text",
      updated_at: "ts",
    },
    children: [
      {
        // Default resources: each new occurrence gets them at 100%.
        kind: "scalar",
        field: "resource_ids",
        table: "task_recurrence_resources",
        parentColumn: "recurrence_id",
        valueColumn: "resource_id",
        valueType: "text",
      },
    ],
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "summary_task_id", ref: "tasks", onDelete: "cascade" },
    ],
    projectField: "project_id",
    source: "src/modules/schedule/recurrence-store.ts",
  },
  {
    key: "task_comments",
    table: "task_comments",
    module: "tasks",
    entityType: "task_comment",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      task_id: "text",
      author_id: "text",
      author_name: "text",
      body: "text",
      created_at: "ts",
      /**
       * Reply to this comment (1.11.0). One level only: a reply to a reply
       * is stored against the top comment of the thread. NULL = top level.
       */
      parent_id: "text",
      /** Pinned as a key decision (1.11.0); NULL = not pinned. */
      pinned_at: "ts",
      pinned_by: "text",
      pinned_by_name: "text",
    },
    children: [
      {
        kind: "scalar",
        field: "mentions",
        table: "task_comment_mentions",
        parentColumn: "comment_id",
        valueColumn: "mention",
        valueType: "text",
      },
    ],
    fks: [
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "parent_id", ref: "task_comments", onDelete: "set null" },
    ],
    label: (r) => s(r.body)?.slice(0, 60) ?? null,
    source: "src/modules/tasks/store.ts (tasksMemory.comments)",
  },
  {
    key: "task_date_changes",
    table: "task_date_changes",
    module: "tasks",
    entityType: "task_date_change",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      task_id: "text",
      old_start: "date",
      old_due: "date",
      new_start: "date",
      new_due: "date",
      /** Part-day dates (1.25): the times that went with them, when set. */
      old_start_time: "text",
      old_due_time: "text",
      new_start_time: "text",
      new_due_time: "text",
      reason: "text",
      source: "text",
      changed_by: "text",
      changed_by_name: "text",
      changed_at: "ts",
    },
    fks: [
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
    ],
    label: (r) => s(r.reason)?.slice(0, 60) ?? null,
    projectField: "project_id",
    source: "src/modules/tasks/store.ts (tasksMemory.dateChanges)",
  },
  /**
   * Append-oriented status history (peer of task_date_changes).
   * No created_at/version/deleted_at — same shape as date-change peers.
   * UI Board/Gantt agents: call recordTaskStatusChange on status writes.
   */
  {
    key: "task_status_events",
    table: "task_status_events",
    module: "tasks",
    entityType: "task_status_event",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      task_id: "text",
      from_status: "text",
      to_status: "text",
      changed_at: "ts",
      changed_by: "text",
      changed_by_name: "text",
    },
    fks: [
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
    ],
    label: (r) =>
      [s(r.from_status), s(r.to_status)].filter(Boolean).join(" → ") || null,
    projectField: "project_id",
    source: "src/modules/tasks/store.ts (tasksMemory.statusEvents)",
  },
  /**
   * Status pulses (1.11.0): a person's short "how is this going" on a task —
   * on_track | at_risk | blocked plus a summary of up to 280 characters.
   * Append-only, like task_status_events. at_risk and blocked keep
   * tasks.at_risk on; on_track clears it (see src/modules/tasks/activity.ts).
   */
  {
    key: "task_status_updates",
    table: "task_status_updates",
    module: "tasks",
    entityType: "task_status_update",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      task_id: "text",
      pulse: "text",
      summary: "text",
      author_id: "text",
      author_name: "text",
      created_at: "ts",
      // At risk / Blocked episodes (1.46.0): the entry's episode, its
      // back-on-track date then, and what the entry did.
      episode_id: "text",
      target_date: "date",
      entry_kind: "text",
    },
    fks: [
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
    ],
    label: (r) =>
      [s(r.pulse), s(r.summary)?.slice(0, 60)].filter(Boolean).join(": ") ||
      null,
    projectField: "project_id",
    source: "src/modules/tasks/store.ts (tasksMemory.statusUpdates)",
  },
  /**
   * At risk / Blocked episodes (1.46.0): one stretch of time a task is at
   * risk or blocked, from `since` to back on track, with a back-on-track
   * date (`target`) and reminder state. Its dated notes are the status
   * pulses carrying episode_id. Rules: src/modules/tasks/episodes.ts.
   */
  {
    key: "task_risk_episodes",
    table: "task_risk_episodes",
    module: "tasks",
    entityType: "task_risk_episode",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      task_id: "text",
      level: "text",
      since: "date",
      target: "date",
      target_moves: "int",
      source: "text",
      prior_status: "text",
      opened_by: "text",
      opened_by_name: "text",
      opened_at: "ts",
      closed_on: "date",
      closed_at: "ts",
      closed_by: "text",
      closed_by_name: "text",
      close_reason: "text",
      heads_up_on: "date",
      reminded_on: "date",
      reminder_count: "int",
    },
    fks: [
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
    ],
    label: (r) =>
      [s(r.level), s(r.since)].filter(Boolean).join(" since ") || null,
    projectField: "project_id",
    source: "src/modules/tasks/store.ts (tasksMemory.riskEpisodes)",
  },
  /**
   * Handover notes (1.13.0): short notes a PM leaves at the top of a project
   * for whoever comes in next ("Hold Pour slab until the vendor confirms").
   * Optional link to one task. Open → done (and back); either can be
   * archived (and restored). Audited; live topic "project".
   */
  {
    key: "project_handover_notes",
    table: "project_handover_notes",
    module: "projects",
    entityType: "project_handover_note",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      body: "text",
      /** Linked task; NULL when none (or when that task is deleted). */
      task_id: "text",
      author_id: "text",
      author_name: "text",
      created_at: "ts",
      updated_at: "ts",
      done_at: "ts",
      done_by: "text",
      done_by_name: "text",
      archived_at: "ts",
      archived_by: "text",
      archived_by_name: "text",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "task_id", ref: "tasks", onDelete: "set null" },
    ],
    label: (r) => s(r.body)?.slice(0, 60) ?? null,
    projectField: "project_id",
    source: "src/modules/handover/store.ts (handoverMemory.notes)",
  },
  /**
   * Per person, per project (1.13.0): whether the handover card is
   * collapsed, and when they last looked at the notes (drives the "new
   * since your last visit" dot). A view preference, so not audited.
   */
  {
    key: "project_handover_reads",
    table: "project_handover_reads",
    module: "projects",
    entityType: "project_handover_read",
    container: "array",
    pk: "id",
    columns: {
      /** `${project_id}:${user_id}` */
      id: "text",
      org_id: "text",
      project_id: "text",
      user_id: "text",
      /** NULL = never chosen (the card opens when there are open notes). */
      collapsed: "bool",
      last_seen_at: "ts",
      updated_at: "ts",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    noAudit: true,
    projectField: "project_id",
    source: "src/modules/handover/store.ts (handoverMemory.reads)",
  },
  {
    key: "task_digest_runs",
    table: "task_digest_runs",
    module: "tasks",
    entityType: "task_digest_run",
    container: "map",
    pk: "id",
    mapKey: (r) => String(r.id),
    columns: {
      id: "text",
      org_id: "text",
      digest_date: "date",
      user_id: "text",
      notification_id: "text",
      item_count: "int",
      escalated_count: "int",
      emailed: "bool",
      created_at: "ts",
    },
    uniques: [["digest_date", "user_id"]],
    noAudit: true,
    source: "src/modules/tasks/overdue-digest.ts (digestRuns)",
  },
  {
    key: "schedule_baselines",
    table: "schedule_baselines",
    module: "schedule",
    entityType: "baseline",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      name: "text",
      created_at: "ts",
      kind: "text",
      contract_id: "text",
      slot: "int",
      costs: "json",
    },
    children: [
      {
        kind: "object",
        field: "tasks",
        table: "schedule_baseline_tasks",
        parentColumn: "baseline_id",
        columns: { id: "text", start_date: "date", end_date: "date", duration: "float", work: "float", cost: "float" },
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.name),
    projectField: "project_id",
    source: "src/modules/schedule/baselines.ts (baselines)",
  },
  {
    key: "schedule_calendars",
    table: "schedule_calendars",
    module: "schedule",
    entityType: "schedule_calendar",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      msp_uid: "int",
      name: "text",
      is_project_calendar: "bool",
      /** Kept in sync with working_times when the calendar has them. */
      hours_per_day: "float",
      /**
       * Shift hours per weekday (release H): seven lists (0 = Sunday) of
       * { from: "07:00", to: "12:00" }. Null = a day-based calendar.
       */
      working_times: "json",
    },
    children: [
      {
        kind: "object",
        field: "weekdays",
        table: "schedule_calendar_weekdays",
        parentColumn: "calendar_id",
        columns: { day: "int", working: "bool" },
      },
      {
        kind: "object",
        field: "exceptions",
        table: "schedule_calendar_exceptions",
        parentColumn: "calendar_id",
        // times (release H): working hours on that date; null = the weekday's.
        columns: { date: "date", name: "text", working: "bool", times: "json" },
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.name),
    projectField: "project_id",
    source: "src/modules/schedule/import/store.ts (calendars)",
  },
  {
    key: "schedule_resources",
    table: "schedule_resources",
    module: "schedule",
    entityType: "schedule_resource",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      msp_uid: "int",
      name: "text",
      type: "text",
      user_id: "text",
      calendar_id: "text",
      max_units: "float",
      standard_rate: "float",
      /** Material unit label ("m³", "t"). */
      unit_label: "text",
      /** Phase 3 cost loading: charge per use and the cost code it rolls up to. */
      cost_per_use: "float",
      cost_code_id: "text",
      /**
       * Most planned overtime hours a week (labour rules, union agreements;
       * release D). Null = no cap. Going over shows as over-allocation.
       */
      max_overtime_week: "float",
      /**
       * Units over time (1.40), as Project's Resource Availability:
       * [{ from, to, units }] with dates YYYY-MM-DD (null = open). None =
       * `max_units` for all time (lib/schedule/availability.ts).
       */
      availability: "json",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      {
        column: "calendar_id",
        ref: "schedule_calendars",
        onDelete: "set null",
      },
      { column: "cost_code_id", ref: "cost_codes", onDelete: "set null" },
    ],
    label: (r) => s(r.name),
    projectField: "project_id",
    source: "src/modules/schedule/import/store.ts (resources)",
  },
  {
    /**
     * Rate table: a resource's rate can change over time. Each row applies
     * from `effective_from` (null = from the start) until the next row.
     * Cost loading (lib/schedule/cost-loading.ts) uses the rate in force on
     * each working day. `schedule_resources.standard_rate` mirrors the rate
     * in force today.
     */
    key: "schedule_resource_rates",
    table: "schedule_resource_rates",
    module: "schedule",
    entityType: "schedule_resource_rate",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      resource_id: "text",
      effective_from: "date",
      /** TT$ per hour (work) or per unit (material). */
      standard_rate: "float",
      /**
       * TT$ per planned overtime hour from `effective_from`. Null = 1.5 ×
       * the standard rate (the timesheet multiplier).
       */
      overtime_rate: "float",
      /** Project's cost rate table, A to E (1.40). Null = A. */
      rate_table: "text",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "resource_id", ref: "schedule_resources", onDelete: "cascade" },
    ],
    projectField: "project_id",
    source: "src/modules/schedule/import/store.ts (resource rates)",
  },
  {
    key: "schedule_assignments",
    table: "schedule_assignments",
    module: "schedule",
    entityType: "schedule_assignment",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      task_id: "text",
      resource_id: "text",
      units: "float",
      /** Planned hours on this assignment (duration × hours/day × units). */
      work_hours: "float",
      /**
       * Work contour (lib/schedule/contours.ts): flat, back_loaded,
       * front_loaded, double_peak, early_peak, late_peak, bell, turtle.
       * Null reads as flat.
       */
      contour: "text",
      /**
       * Planned overtime hours within `work_hours` (Microsoft Project's
       * Overtime Work; release D). Regular hours = work − overtime, and the
       * duration comes from regular hours only. Null = none.
       */
      overtime_hours: "float",
      /** The resource's cost rate table this assignment is costed at, A to E (1.40). Null = A. */
      rate_table: "text",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "resource_id", ref: "schedule_resources", onDelete: "cascade" },
    ],
    projectField: "project_id",
    source: "src/modules/schedule/import/store.ts (assignments)",
  },
  {
    /**
     * Hours a person typed for one day of an assignment (the usage grid, or
     * a Project file's timephased work that differs from the contour). Only
     * typed days are stored; the other days follow the contour
     * (lib/schedule/timephased.ts). One row per assignment and date.
     */
    key: "schedule_assignment_days",
    table: "schedule_assignment_days",
    module: "schedule",
    entityType: "schedule_assignment_day",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      assignment_id: "text",
      date: "date",
      /** Regular hours that day. */
      hours: "float",
      /** Planned overtime hours that day (release D). */
      overtime_hours: "float",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "assignment_id", ref: "schedule_assignments", onDelete: "cascade" },
    ],
    projectField: "project_id",
    source: "src/modules/schedule/import/store.ts (assignment days)",
  },
  {
    /**
     * Pieces of a split task (lib/schedule/segments.ts). A task with no rows
     * is not split. The task row keeps its overall start and finish; the
     * pause before a piece is explained by that piece's `reason`. Rows with a
     * `scenario_id` belong to a what-if draft (levelling that splits) and
     * become the task's own when the draft is applied.
     */
    key: "task_segments",
    table: "task_segments",
    module: "schedule",
    entityType: "task_segment",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      task_id: "text",
      /** Null = the task's own pieces; else a what-if draft's. */
      scenario_id: "text",
      /** 0 = the first piece. */
      seq: "int",
      start: "date",
      /** Inclusive. */
      finish: "date",
      /** Why the task paused before this piece ("Rain", "Crane crew on 'Pour slab L2'"). */
      reason: "text",
      /** manual | leveling */
      source: "text",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "scenario_id", ref: "schedule_scenarios", onDelete: "cascade" },
    ],
    projectField: "project_id",
    label: (r) => s(r.reason),
    source: "src/modules/schedule/segments-store.ts",
  },
  {
    key: "master_schedules",
    table: "master_schedules",
    module: "schedule",
    entityType: "master_schedule",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      name: "text",
      description: "text",
      created_by: "text",
      created_at: "ts",
      updated_at: "ts",
      version: "int",
    },
    label: (r) => s(r.name),
    source: "src/modules/schedule/master-store.ts (masters)",
  },
  {
    key: "master_schedule_members",
    table: "master_schedule_members",
    module: "schedule",
    entityType: "master_schedule_member",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      master_id: "text",
      project_id: "text",
      wbs_prefix: "text",
      position: "int",
    },
    fks: [
      { column: "master_id", ref: "master_schedules", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
    ],
    uniques: [["master_id", "project_id"]],
    projectField: "project_id",
    source: "src/modules/schedule/master-store.ts (members)",
  },
  {
    key: "master_interface_links",
    table: "master_interface_links",
    module: "schedule",
    entityType: "master_interface_link",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      master_id: "text",
      pred_task_id: "text",
      succ_task_id: "text",
      type: "text",
      lag_days: "int",
    },
    fks: [
      { column: "master_id", ref: "master_schedules", onDelete: "cascade" },
      { column: "pred_task_id", ref: "tasks", onDelete: "cascade" },
      { column: "succ_task_id", ref: "tasks", onDelete: "cascade" },
    ],
    uniques: [["master_id", "pred_task_id", "succ_task_id"]],
    source: "src/modules/schedule/master-store.ts (interface links)",
  },
  {
    key: "schedule_scenarios",
    table: "schedule_scenarios",
    module: "schedule",
    entityType: "schedule_scenario",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      master_id: "text",
      name: "text",
      created_by: "text",
      created_at: "ts",
      updated_at: "ts",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "master_id", ref: "master_schedules", onDelete: "cascade" },
    ],
    label: (r) => s(r.name),
    projectField: "project_id",
    source: "src/modules/schedule/scenario-store.ts (scenarios)",
  },
  {
    key: "schedule_scenario_dates",
    table: "schedule_scenario_dates",
    module: "schedule",
    entityType: "schedule_scenario_date",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      scenario_id: "text",
      task_id: "text",
      start_date: "date",
      end_date: "date",
      times_set: "bool",
      start_time: "text",
      end_time: "text",
    },
    fks: [
      {
        column: "scenario_id",
        ref: "schedule_scenarios",
        onDelete: "cascade",
      },
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
    ],
    uniques: [["scenario_id", "task_id"]],
    source: "src/modules/schedule/scenario-store.ts (dates)",
  },
  {
    /**
     * Planned overtime a what-if draft proposes ("Recover the finish"):
     * one row per assignment. Apply sets each assignment's
     * `overtime_hours`; Discard drops the rows with the draft.
     */
    key: "schedule_scenario_overtime",
    table: "schedule_scenario_overtime",
    module: "schedule",
    entityType: "schedule_scenario_overtime",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      scenario_id: "text",
      task_id: "text",
      assignment_id: "text",
      /** The assignment's overtime hours when the draft is applied. */
      overtime_hours: "float",
      /**
       * Hours to save with the overtime when the assignment has none stored
       * (they followed the duration, which the draft changes). Null = keep.
       */
      work_hours: "float",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "scenario_id", ref: "schedule_scenarios", onDelete: "cascade" },
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "assignment_id", ref: "schedule_assignments", onDelete: "cascade" },
    ],
    uniques: [["scenario_id", "assignment_id"]],
    projectField: "project_id",
    source: "src/modules/schedule/scenario-store.ts (overtime)",
  },
  {
    /**
     * Saved Gantt views: a name plus the Gantt's settings (filter, columns,
     * zoom, date window, baseline / critical-path toggles) as JSON. Private
     * views belong to `owner`; shared views are for the whole project team
     * and need schedule.edit to save. The browser's own default stays in
     * localStorage (`pm-tu:gantt-prefs:*`).
     */
    key: "schedule_views",
    table: "schedule_views",
    module: "schedule",
    entityType: "schedule_view",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      name: "text",
      /** User id of whoever saved it. */
      owner: "text",
      shared: "bool",
      settings: "json",
      created_at: "ts",
      updated_at: "ts",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.name),
    projectField: "project_id",
    source: "src/modules/schedule/views-store.ts",
  },
  {
    key: "schedule_import_batches",
    table: "schedule_import_batches",
    module: "schedule",
    entityType: "schedule_import_batch",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      filename: "text",
      format: "text",
      created_at: "ts",
      created_by: "text",
      created_by_name: "text",
      undone_at: "ts",
      unsupported_stash: "text",
      change_summary: "text",
      /** JSON UpdateReview: the 14 checks and what the update changed (1.50.0). */
      update_review: "text",
      mode: "text",
      backup_file_id: "text",
      replaced_task_ids: "json",
      updated_task_ids: "json",
      updated_snapshots: "json",
      /** The file's data date (status date) for this update (1.49.0). */
      data_date: "date",
      /** "Update n" (1.49.0). */
      update_no: "int",
      /** Whose progress this import used: file | app (1.49.0). */
      progress_from: "text",
      /** The import set the project's status date from the data date; undo puts this back. */
      status_date_set: "bool",
      prev_status_date: "date",
    },
    children: [
      {
        kind: "scalar",
        field: "task_ids",
        table: "schedule_import_batch_tasks",
        parentColumn: "batch_id",
        valueColumn: "task_id",
        valueType: "text",
      },
      {
        kind: "scalar",
        field: "calendar_ids",
        table: "schedule_import_batch_calendars",
        parentColumn: "batch_id",
        valueColumn: "calendar_id",
        valueType: "text",
      },
      {
        kind: "scalar",
        field: "resource_ids",
        table: "schedule_import_batch_resources",
        parentColumn: "batch_id",
        valueColumn: "resource_id",
        valueType: "text",
      },
      {
        kind: "scalar",
        field: "assignment_ids",
        table: "schedule_import_batch_assignments",
        parentColumn: "batch_id",
        valueColumn: "assignment_id",
        valueType: "text",
      },
      {
        kind: "scalar",
        field: "baseline_ids",
        table: "schedule_import_batch_baselines",
        parentColumn: "batch_id",
        valueColumn: "baseline_id",
        valueType: "text",
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.filename),
    projectField: "project_id",
    source: "src/modules/schedule/import/store.ts (batches)",
  },

  // ---------------- budget / cost ----------------
  {
    key: "cost_codes",
    table: "cost_codes",
    module: "budget",
    entityType: "cost_code",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      code: "text",
      name: "text",
      category: "text",
    },
    label: (r) => [s(r.code), s(r.name)].filter(Boolean).join(" ") || null,
    source: "src/modules/budget/store.ts (costCodes)",
  },
  {
    key: "budget_lines",
    table: "budget_lines",
    module: "budget",
    entityType: "budget_line",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      cost_code_id: "text",
      original_amount_base: "float",
      revised_amount_base: "float",
      committed_base: "float",
      actual_base: "float",
      forecast_base: "float",
      updated_at: "ts",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "cost_code_id", ref: "cost_codes" },
    ],
    projectField: "project_id",
    source: "src/modules/budget/store.ts (budgetLines)",
  },
  {
    key: "cost_entries",
    table: "cost_entries",
    module: "budget",
    entityType: "cost_entry",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      cost_code_id: "text",
      amount_base: "float",
      description: "text",
      entry_date: "date",
      po_id: "text",
      timesheet_id: "text",
      updated_at: "ts",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "cost_code_id", ref: "cost_codes" },
      { column: "po_id", ref: "purchase_orders", onDelete: "set null" },
    ],
    label: (r) => s(r.description),
    projectField: "project_id",
    source: "src/modules/budget/cost-entries.ts (entries)",
  },
  {
    key: "forecast_lines",
    table: "forecast_lines",
    module: "budget",
    entityType: "forecast_line",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      project_id: "text",
      cost_code_id: "text",
      forecast_base: "float",
      as_of: "text",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "cost_code_id", ref: "cost_codes" },
    ],
    projectField: "project_id",
    source: "src/modules/budget/cost-entries.ts (forecasts)",
  },

  // ---------------- procurement ----------------
  {
    key: "purchase_requests",
    table: "purchase_requests",
    module: "procurement",
    entityType: "purchase_request",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      title: "text",
      status: "text",
      requested_by: "text",
      notes: "text",
      created_at: "ts",
      updated_at: "ts",
    },
    children: [
      {
        kind: "object",
        field: "items",
        table: "purchase_request_items",
        parentColumn: "pr_id",
        columns: {
          id: "text",
          description: "text",
          qty: "float",
          unit: "text",
          cost_code_id: "text",
          est_unit_price_base: "float",
        },
        collectionKey: "purchase_request_items",
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/procurement/store.ts (prs)",
  },
  {
    key: "purchase_orders",
    table: "purchase_orders",
    module: "procurement",
    entityType: "purchase_order",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      pr_id: "text",
      supplier_id: "text",
      number: "text",
      status: "text",
      currency: "text",
      fx_rate: "float",
      expected_delivery: "date",
      total: "float",
      total_base: "float",
      created_at: "ts",
      submitted_at: "ts",
      submitted_by: "text",
      approved_at: "ts",
      updated_at: "ts",
    },
    children: [
      {
        kind: "object",
        field: "lines",
        table: "purchase_order_lines",
        parentColumn: "po_id",
        columns: {
          id: "text",
          description: "text",
          qty: "float",
          unit_price: "float",
          cost_code_id: "text",
          amount: "float",
          amount_base: "float",
        },
        collectionKey: "purchase_order_lines",
      },
    ],
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "pr_id", ref: "purchase_requests", onDelete: "set null" },
      { column: "supplier_id", ref: "companies" },
    ],
    cacheFields: ["task_ids"],
    label: (r) => s(r.number),
    projectField: "project_id",
    source: "src/modules/procurement/store.ts (pos)",
  },
  {
    key: "po_task_links",
    table: "po_task_links",
    module: "procurement",
    entityType: "po_task_link",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      po_id: "text",
      task_id: "text",
    },
    fks: [
      { column: "po_id", ref: "purchase_orders", onDelete: "cascade" },
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
    ],
    uniques: [["po_id", "task_id"]],
    source: "src/modules/procurement/store.ts (poTaskLinks)",
  },
  {
    key: "approval_rules",
    table: "approval_rules",
    module: "procurement",
    entityType: "approval_rule",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      name: "text",
      min_amount_base: "float",
      max_amount_base: "float",
      approver_role: "text",
      escalate_after_hours: "float",
    },
    label: (r) => s(r.name),
    source: "src/modules/procurement/store.ts (rules)",
  },
  {
    key: "approvals",
    table: "approvals",
    module: "procurement",
    entityType: "approval",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      entity_type: "text",
      entity_id: "text",
      status: "text",
      assignee_role: "text",
      amount_base: "float",
      due_at: "ts",
      decided_at: "ts",
      decided_by: "text",
      comment: "text",
    },
    source: "src/modules/procurement/store.ts (approvals)",
  },
  {
    key: "deliveries",
    table: "deliveries",
    module: "procurement",
    entityType: "delivery",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      po_id: "text",
      project_id: "text",
      status: "text",
      expected_date: "date",
      received_date: "date",
      notes: "text",
    },
    children: [
      {
        kind: "scalar",
        field: "task_ids",
        table: "delivery_tasks",
        parentColumn: "delivery_id",
        valueColumn: "task_id",
        valueType: "text",
      },
    ],
    fks: [
      { column: "po_id", ref: "purchase_orders", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
    ],
    projectField: "project_id",
    source: "src/modules/procurement/store.ts (deliveries)",
  },
  {
    key: "procurement_packages",
    table: "procurement_packages",
    module: "procurement",
    entityType: "procurement_package",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      title: "text",
      method: "text",
      status: "text",
      task_id: "text",
      cost_code_id: "text",
      created_at: "ts",
      updated_at: "ts",
      deleted_at: "ts",
    },
    children: [
      {
        kind: "object",
        field: "steps",
        table: "procurement_package_steps",
        parentColumn: "package_id",
        columns: {
          key: "text",
          phase_id: "text",
          status: "text",
          planned_working_days: "float",
          planned_start: "date",
          planned_end: "date",
          notes: "text",
        },
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/procurement/packages/store.ts (packages)",
  },
  {
    key: "supplier_scorecards",
    table: "supplier_scorecards",
    module: "procurement",
    entityType: "supplier_scorecard",
    container: "map",
    pk: "id",
    mapKey: (r) => String(r.company_id),
    columns: {
      id: "text",
      org_id: "text",
      company_id: "text",
      rating: "float",
      on_time_pct: "float",
      spend_base: "float",
      open_pos: "float",
      late_deliveries: "float",
      notes: "text",
      computed_at: "ts",
    },
    uniques: [["company_id"]],
    fks: [{ column: "company_id", ref: "companies", onDelete: "cascade" }],
    source: "src/modules/procurement/suppliers/store.ts (scorecards)",
  },
  {
    key: "supplier_compliance_docs",
    table: "supplier_compliance_docs",
    module: "procurement",
    entityType: "supplier_compliance_doc",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      company_id: "text",
      doc_type: "text",
      title: "text",
      expiry_date: "date",
      status: "text",
    },
    fks: [{ column: "company_id", ref: "companies", onDelete: "cascade" }],
    label: (r) => s(r.title),
    source: "src/modules/procurement/suppliers/store.ts (compliance)",
  },

  // ---------------- documents ----------------
  // ---------------- files ----------------
  {
    key: "file_objects",
    table: "file_objects",
    module: "documents",
    entityType: "file_object",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      purpose: "text",
      filename: "text",
      mime: "text",
      size_bytes: "bigint",
      sha256: "text",
      storage_key: "text",
      uploaded_by: "text",
      uploaded_at: "ts",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "set null" }],
    uniques: [["storage_key"]],
    label: (r) => s(r.filename),
    projectField: "project_id",
    source:
      "src/lib/files/store.ts (files; bytes on disk under <data dir>/files)",
  },

  {
    key: "documents",
    table: "documents",
    module: "documents",
    entityType: "document",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      title: "text",
      doc_type: "text",
      current_revision: "text",
      deleted_at: "ts",
    },
    children: [
      {
        kind: "object",
        field: "revisions",
        table: "document_revisions",
        parentColumn: "document_id",
        columns: {
          id: "text",
          revision: "text",
          file_name: "text",
          uploaded_at: "text",
          uploaded_by: "text",
          notes: "text",
          file_id: "text",
        },
        fks: [{ column: "file_id", ref: "file_objects", onDelete: "set null" }],
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/documents/store.ts (docs)",
  },
  {
    key: "document_task_links",
    table: "document_task_links",
    module: "documents",
    entityType: "document_task_link",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      document_id: "text",
      task_id: "text",
    },
    fks: [
      { column: "document_id", ref: "documents", onDelete: "cascade" },
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
    ],
    uniques: [["document_id", "task_id"]],
    label: (r) => s(r.document_id),
    source: "src/modules/documents/store.ts (documentTaskLinks)",
  },

  // ---------------- meeting notes (1.14.0) ----------------
  /**
   * Meeting notes / scratchpad beside Schedule, Tasks and Documents: a
   * title, a meeting date, attendees (project members) and a Markdown body.
   * `version` guards autosave against a second editor's save. Attendees are
   * user ids in a child table with no FK to users (project_members has
   * none either), checked against the project team when saved.
   */
  {
    key: "meeting_notes",
    table: "meeting_notes",
    module: "notes",
    entityType: "meeting_note",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      title: "text",
      meeting_date: "date",
      body: "text",
      version: "int",
      created_by: "text",
      created_by_name: "text",
      created_at: "ts",
      updated_by: "text",
      updated_by_name: "text",
      updated_at: "ts",
      deleted_at: "ts",
    },
    children: [
      {
        kind: "scalar",
        field: "attendee_ids",
        table: "meeting_note_attendees",
        parentColumn: "note_id",
        valueColumn: "user_id",
        valueType: "text",
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    // Autosave writes an audit row per save; the full body on each would
    // bloat the hash-chained log. Rows still say who changed which field.
    redact: ["body"],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/notes/store.ts (notes)",
  },
  /**
   * A task made from a note line with Convert to task. The task links back
   * to its note through this row; the note line carries a link to the task.
   * `line_text` is the line as it read when converted.
   */
  {
    key: "meeting_note_task_links",
    table: "meeting_note_task_links",
    module: "notes",
    entityType: "meeting_note_task_link",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      note_id: "text",
      task_id: "text",
      line_text: "text",
      created_by: "text",
      created_by_name: "text",
      created_at: "ts",
    },
    fks: [
      { column: "note_id", ref: "meeting_notes", onDelete: "cascade" },
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
    ],
    uniques: [["note_id", "task_id"]],
    label: (r) => s(r.line_text)?.slice(0, 60) ?? null,
    projectField: "project_id",
    source: "src/modules/notes/store.ts (noteTaskLinks)",
  },

  // ---------------- field ----------------
  {
    key: "daily_logs",
    table: "daily_logs",
    module: "field",
    entityType: "daily_log",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      log_date: "date",
      weather: "text",
      temperature_c: "float",
      wind_kmh: "float",
      weather_source: "text",
      summary: "text",
      workforce: "float",
      created_by: "text",
      deleted_at: "ts",
      updated_at: "ts",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.log_date),
    projectField: "project_id",
    source: "src/modules/field/daily-logs.ts (logs)",
  },
  {
    key: "timesheet_entries",
    table: "timesheet_entries",
    module: "field",
    entityType: "timesheet_entry",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      work_date: "date",
      kind: "text",
      name: "text",
      trade: "text",
      task_id: "text",
      hours: "float",
      overtime_hours: "float",
      rate: "float",
      notes: "text",
      status: "text",
      created_by: "text",
      created_by_id: "text",
      approved_by: "text",
      approved_at: "ts",
      created_at: "ts",
      updated_at: "ts",
      deleted_at: "ts",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => `${s(r.work_date)} · ${s(r.name)}`,
    projectField: "project_id",
    source: "src/modules/field/timesheets.ts (entries)",
  },
  {
    key: "site_photos",
    table: "site_photos",
    module: "field",
    entityType: "site_photo",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      caption: "text",
      taken_at: "text",
      taken_by: "text",
      url: "text",
      lat: "float",
      lng: "float",
      file_id: "text",
      daily_log_id: "text",
      deleted_at: "ts",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "file_id", ref: "file_objects", onDelete: "set null" },
      { column: "daily_log_id", ref: "daily_logs", onDelete: "set null" },
    ],
    label: (r) => s(r.caption),
    projectField: "project_id",
    source: "src/modules/field/photos.ts (photos)",
  },

  // ---------------- field control ----------------
  ...(
    [
      [
        "rfis",
        "rfi",
        {
          number: "text",
          subject: "text",
          question: "text",
          status: "text",
          answer: "text",
          ball_in_court_id: "text",
          ball_in_court_name: "text",
          due_date: "date",
        },
        (r: Record<string, unknown>) =>
          [s(r.number), s(r.subject)].filter(Boolean).join(" ") || null,
        "rfis",
      ],
      [
        "submittals",
        "submittal",
        {
          number: "text",
          title: "text",
          spec_section: "text",
          status: "text",
          ball_in_court_id: "text",
          ball_in_court_name: "text",
          due_date: "date",
        },
        (r: Record<string, unknown>) =>
          [s(r.number), s(r.title)].filter(Boolean).join(" ") || null,
        "submittals",
      ],
      [
        "change_orders",
        "change_order",
        {
          number: "text",
          title: "text",
          amount_base: "float",
          schedule_impact_days: "float",
          linked_rfi_id: "text",
          cost_code_id: "text",
          status: "text",
          contract_id: "text",
          variation_kind: "text",
          clause_ref_id: "text",
          instructed_at: "date",
          instructed_by_role_key: "text",
          proposal_due_at: "date",
          claim_id: "text",
          section_id: "text",
        },
        (r: Record<string, unknown>) =>
          [s(r.number), s(r.title)].filter(Boolean).join(" ") || null,
        "changes",
      ],
      [
        "punch_items",
        "punch_item",
        {
          title: "text",
          location: "text",
          status: "text",
          created_by: "text",
          assignee_id: "text",
          assignee_name: "text",
          due_date: "date",
          photo_url: "text",
          updated_at: "ts",
        },
        (r: Record<string, unknown>) => s(r.title),
        "punch",
      ],
      [
        "inspections",
        "inspection",
        {
          title: "text",
          template_id: "text",
          result: "text",
          inspected_at: "text",
          punch_id: "text",
          created_by: "text",
        },
        (r: Record<string, unknown>) => s(r.title),
        "inspections",
      ],
      [
        "meetings",
        "meeting",
        {
          title: "text",
          meeting_at: "text",
          notes: "text",
          action_item: "text",
          action_task_id: "text",
        },
        (r: Record<string, unknown>) => s(r.title),
        "meetings",
      ],
      [
        "drawing_pins",
        "drawing_pin",
        { document_id: "text", x: "float", y: "float", note: "text" },
        (r: Record<string, unknown>) => s(r.note),
        "pins",
      ],
    ] as const
  ).map(([table, entityType, cols, label, variable]): EntitySpec => ({
    key: table,
    table,
    module: "field-control",
    entityType,
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      ...(cols as Record<string, ColType>),
      deleted_at: "ts",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      ...(table === "drawing_pins"
        ? [
            {
              column: "document_id",
              ref: "documents",
              onDelete: "set null" as const,
            },
          ]
        : []),
    ],
    ...(table === "inspections"
      ? {
          children: [
            {
              kind: "object" as const,
              field: "items",
              table: "inspection_item_results",
              parentColumn: "inspection_id",
              columns: {
                label: "text",
                passed: "bool",
                note: "text",
              } as Record<string, ColType>,
            },
          ],
        }
      : {}),
    label,
    projectField: "project_id",
    source: `src/modules/field-control/store.ts (${variable})`,
  })),
  {
    key: "automations",
    table: "automations",
    module: "field-control",
    entityType: "automation",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      name: "text",
      trigger: "text",
      action: "text",
      enabled: "bool",
      recipe: "text",
    },
    label: (r) => s(r.name),
    source: "src/modules/field-control/store.ts (automations)",
  },
  {
    key: "automation_runs",
    table: "automation_runs",
    module: "field-control",
    entityType: "automation_run",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      automation_id: "text",
      ran_at: "ts",
      result: "text",
    },
    fks: [{ column: "automation_id", ref: "automations", onDelete: "cascade" }],
    source: "src/modules/field-control/store.ts (automationRuns)",
  },

  // ---------------- extend ----------------
  {
    key: "portal_users",
    table: "portal_users",
    module: "extend",
    entityType: "portal_user",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      email: "text",
      display_name: "text",
      portal: "text",
      user_id: "text",
      last_login_at: "ts",
    },
    children: [
      {
        kind: "scalar",
        field: "project_ids",
        table: "portal_user_projects",
        parentColumn: "portal_user_id",
        valueColumn: "project_id",
        valueType: "text",
      },
    ],
    label: (r) => s(r.display_name) ?? s(r.email),
    source: "src/modules/extend/store.ts (portals)",
  },
  {
    key: "alert_channels",
    table: "alert_channels",
    module: "extend",
    entityType: "alert_channel",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      channel: "text",
      target: "text",
      enabled: "bool",
      last_sent_at: "ts",
    },
    label: (r) => s(r.channel),
    source: "src/modules/extend/store.ts (channels)",
  },
  {
    key: "alert_deliveries",
    table: "alert_deliveries",
    module: "extend",
    entityType: "alert_delivery",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      channel_id: "text",
      channel: "text",
      body: "text",
      status: "text",
      created_at: "ts",
    },
    fks: [{ column: "channel_id", ref: "alert_channels", onDelete: "cascade" }],
    source: "src/modules/extend/store.ts (deliveries)",
  },
  {
    key: "ai_summaries",
    table: "ai_summaries",
    module: "extend",
    entityType: "ai_summary",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      kind: "text",
      draft: "text",
      status: "text",
      created_at: "ts",
      reviewed_by: "text",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    projectField: "project_id",
    source: "src/modules/extend/store.ts (summaries)",
  },

  // ---------------- announcements / notifications ----------------
  {
    key: "announcements",
    table: "announcements",
    module: "announcements",
    entityType: "announcement",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      title: "text",
      body: "text",
      severity: "text",
      created_at: "ts",
      created_by: "text",
    },
    label: (r) => s(r.title),
    source: "src/modules/announcements/store.ts (announcements)",
  },
  {
    key: "in_record_alerts",
    table: "in_record_alerts",
    module: "announcements",
    entityType: "in_record_alert",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      entity_type: "text",
      entity_id: "text",
      message: "text",
      severity: "text",
      created_at: "ts",
    },
    label: (r) => s(r.message),
    source: "src/modules/announcements/store.ts (alerts)",
  },
  {
    key: "notifications",
    table: "notifications",
    module: "notifications",
    entityType: "notification",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      user_id: "text",
      title: "text",
      body: "text",
      event_key: "text",
      project_id: "text",
      entity_type: "text",
      entity_id: "text",
      href: "text",
      read_at: "ts",
      created_at: "ts",
      // Task change notices (1.54.0): who made the change, what was told.
      actor_id: "text",
      meta: "json",
    },
    children: [
      {
        kind: "scalar",
        field: "channels",
        table: "notification_channels",
        parentColumn: "notification_id",
        valueColumn: "channel",
        valueType: "text",
      },
    ],
    fks: [
      { column: "user_id", ref: "users", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "set null" },
    ],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/notifications/store.ts (notifications)",
  },
  {
    key: "mentions",
    table: "mentions",
    module: "notifications",
    entityType: "mention",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      source_type: "text",
      source_id: "text",
      parent_type: "text",
      parent_id: "text",
      project_id: "text",
      mentioned_user_id: "text",
      author_id: "text",
      source_label: "text",
      snippet: "text",
      href: "text",
      notification_id: "text",
      created_at: "ts",
      read_at: "ts",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "notification_id", ref: "notifications", onDelete: "set null" },
    ],
    label: (r) => s(r.source_label),
    projectField: "project_id",
    source: "src/modules/mentions/store.ts (mentions)",
  },
  /**
   * "Flag blocker / Request input" (1.12.0): one person asks another project
   * member a short question about a task, with a deadline and an optional
   * "this blocks the task". status: open | answered | acknowledged |
   * cancelled. Listed after notifications (and mentions) so a flush writes
   * the addressee's notification before the row that points at it.
   */
  {
    key: "input_requests",
    table: "input_requests",
    module: "tasks",
    entityType: "input_request",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      task_id: "text",
      from_user_id: "text",
      from_name: "text",
      to_user_id: "text",
      to_name: "text",
      question: "text",
      deadline: "date",
      blocking: "bool",
      status: "text",
      answer: "text",
      pulse_id: "text",
      notification_id: "text",
      created_at: "ts",
      updated_at: "ts",
      answered_at: "ts",
      acknowledged_at: "ts",
      cancelled_at: "ts",
      cancelled_by_name: "text",
    },
    fks: [
      { column: "task_id", ref: "tasks", onDelete: "cascade" },
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "pulse_id", ref: "task_status_updates", onDelete: "set null" },
      { column: "notification_id", ref: "notifications", onDelete: "set null" },
    ],
    label: (r) => s(r.question)?.slice(0, 60) ?? null,
    projectField: "project_id",
    source: "src/modules/input-requests/store.ts (input_requests)",
  },
  /**
   * Needs my input → Acknowledge on items with no state of their own
   * (1.12.0): an approval waiting on your role, or a task whose ball is in
   * your court. `stamp` is what the item looked like then; a change brings
   * the item back. item_type: approval | task (no FK: either table).
   */
  {
    key: "inbox_acks",
    table: "inbox_acks",
    module: "notifications",
    entityType: "inbox_ack",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      user_id: "text",
      item_type: "text",
      item_id: "text",
      stamp: "text",
      acknowledged_at: "ts",
    },
    uniques: [["user_id", "item_type", "item_id"]],
    label: (r) => [s(r.item_type), s(r.item_id)].filter(Boolean).join(" ") || null,
    source: "src/modules/inbox/ack-store.ts (inbox_acks)",
  },

  // ---------------- reports ----------------
  {
    key: "report_schedules",
    table: "report_schedules",
    module: "reports",
    entityType: "report_schedule",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      kind: "text",
      cron: "text",
      enabled: "bool",
      last_run_at: "ts",
    },
    children: [
      {
        kind: "scalar",
        field: "recipients",
        table: "report_schedule_recipients",
        parentColumn: "schedule_id",
        valueColumn: "email",
        valueType: "text",
      },
    ],
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.kind),
    projectField: "project_id",
    source: "src/modules/reports/store.ts (schedules)",
  },
  {
    key: "report_runs",
    table: "report_runs",
    module: "reports",
    entityType: "report_run",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      schedule_id: "text",
      kind: "text",
      project_id: "text",
      title: "text",
      html: "text",
      created_at: "ts",
      period_start: "date",
      period_end: "date",
      as_of: "date",
      generated_by: "text",
      generated_by_name: "text",
      narrative: "text",
      notes: "text",
      text_updated_at: "ts",
      text_updated_by: "text",
      regenerated_from: "text",
      data: "json",
    },
    redact: ["html", "data"],
    children: [
      {
        kind: "scalar",
        field: "emailed_to",
        table: "report_run_recipients",
        parentColumn: "run_id",
        valueColumn: "email",
        valueType: "text",
      },
    ],
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "schedule_id", ref: "report_schedules", onDelete: "set null" },
    ],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/reports/store.ts (runs)",
  },

  // ---------------- scale ----------------
  {
    key: "offline_drafts",
    table: "offline_drafts",
    module: "scale",
    entityType: "offline_draft",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      kind: "text",
      payload: "json",
      body: "text",
      created_by: "text",
      created_at: "ts",
      synced: "bool",
      synced_at: "ts",
      synced_entity_id: "text",
      sync_error: "text",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "synced_entity_id", ref: "daily_logs", onDelete: "set null" },
    ],
    projectField: "project_id",
    source: "src/modules/scale/store.ts (drafts)",
  },
  {
    key: "company_compliance_docs",
    table: "company_compliance_docs",
    module: "scale",
    entityType: "company_compliance_doc",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      company_id: "text",
      company_name: "text",
      doc_type: "text",
      expiry_date: "date",
      status: "text",
    },
    fks: [{ column: "company_id", ref: "companies", onDelete: "set null" }],
    label: (r) =>
      [s(r.company_name), s(r.doc_type)].filter(Boolean).join(" · ") || null,
    source: "src/modules/scale/store.ts (compliance)",
  },
  {
    key: "safety_incidents",
    table: "safety_incidents",
    module: "scale",
    entityType: "safety_incident",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      title: "text",
      severity: "text",
      status: "text",
      reported_at: "text",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.title),
    projectField: "project_id",
    source: "src/modules/scale/store.ts (incidents)",
  },
  {
    key: "payment_applications",
    table: "payment_applications",
    module: "scale",
    entityType: "payment_application",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      number: "text",
      period: "text",
      amount_base: "float",
      retention_base: "float",
      status: "text",
      contract_id: "text",
      statement_kind: "text",
      period_end: "date",
      submitted_at: "date",
      received_at: "date",
      currency: "text",
    },
    fks: [{ column: "project_id", ref: "projects", onDelete: "cascade" }],
    label: (r) => s(r.number),
    projectField: "project_id",
    source: "src/modules/scale/store.ts (payApps)",
  },
  {
    key: "exchange_rates",
    table: "exchange_rates",
    module: "scale",
    entityType: "exchange_rate",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      base: "text",
      quote: "text",
      rate: "float",
      as_of: "text",
      source: "text",
    },
    label: (r) => [s(r.base), s(r.quote)].filter(Boolean).join("/") || null,
    source: "src/modules/scale/store.ts (rates)",
  },
  {
    key: "api_keys",
    table: "api_keys",
    module: "scale",
    entityType: "api_key",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      name: "text",
      prefix: "text",
      hash: "text",
      created_at: "ts",
      revoked_at: "ts",
    },
    children: [
      {
        kind: "scalar",
        field: "scopes",
        table: "api_key_scopes",
        parentColumn: "api_key_id",
        valueColumn: "scope",
        valueType: "text",
      },
    ],
    redact: ["hash"],
    label: (r) => s(r.name),
    source: "src/modules/scale/store.ts (apiKeys)",
  },
  {
    key: "webhooks",
    table: "webhooks",
    module: "scale",
    entityType: "webhook",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      url: "text",
      secret: "text",
      enabled: "bool",
    },
    children: [
      {
        kind: "scalar",
        field: "events",
        table: "webhook_events",
        parentColumn: "webhook_id",
        valueColumn: "event_key",
        valueType: "text",
      },
    ],
    redact: ["secret"],
    label: (r) => s(r.url),
    source: "src/modules/scale/store.ts (webhooks)",
  },
  {
    key: "webhook_deliveries",
    table: "webhook_deliveries",
    module: "scale",
    entityType: "webhook_delivery",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      webhook_id: "text",
      event_key: "text",
      status: "text",
      attempted_at: "ts",
      attempts: "int",
      last_error: "text",
    },
    fks: [{ column: "webhook_id", ref: "webhooks", onDelete: "cascade" }],
    source: "src/modules/scale/store.ts (deliveries)",
  },
  {
    key: "calendar_sync",
    table: "calendar_sync",
    module: "scale",
    entityType: "calendar_sync",
    container: "record",
    pk: "id",
    columns: {
      id: "text",
      provider: "text",
      connected: "bool",
      last_sync_at: "ts",
    },
    source: "src/modules/scale/store.ts (calendar)",
  },
  {
    key: "accounting_link",
    table: "accounting_link",
    module: "scale",
    entityType: "accounting_link",
    container: "record",
    pk: "id",
    columns: {
      id: "text",
      provider: "text",
      connected: "bool",
      last_push_at: "ts",
    },
    source: "src/modules/scale/store.ts (accounting)",
  },
  {
    key: "integration_connections",
    table: "integration_connections",
    module: "scale",
    entityType: "integration_connection",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      kind: "text",
      provider: "text",
      status: "text",
      account_label: "text",
      secret_ref: "text",
      connected_at: "ts",
      connected_by: "text",
      last_sync_at: "ts",
      last_error: "text",
      updated_at: "ts",
    },
    uniques: [["org_id", "kind"]],
    label: (r) =>
      [s(r.kind), s(r.provider)].filter(Boolean).join(" · ") || null,
    source:
      "src/modules/scale/integrations.ts (connections; credentials in org_secrets)",
  },
  {
    key: "import_jobs",
    table: "import_jobs",
    module: "scale",
    entityType: "import_job",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      project_id: "text",
      kind: "text",
      filename: "text",
      file_id: "text",
      status: "text",
      summary: "text",
      created_at: "ts",
      applied_at: "ts",
      created_count: "int",
    },
    fks: [
      { column: "project_id", ref: "projects", onDelete: "cascade" },
      { column: "file_id", ref: "file_objects", onDelete: "set null" },
    ],
    label: (r) => s(r.filename),
    projectField: "project_id",
    source: "src/modules/scale/store.ts (imports)",
  },
  {
    key: "custom_report_defs",
    table: "custom_report_defs",
    module: "scale",
    entityType: "custom_report_def",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      name: "text",
      data_source: "text",
      filters: "text",
      chart: "text",
    },
    children: [
      {
        kind: "scalar",
        field: "columns",
        table: "custom_report_columns",
        parentColumn: "report_id",
        valueColumn: "column_name",
        valueType: "text",
      },
    ],
    label: (r) => s(r.name),
    source: "src/modules/scale/store.ts (customReports)",
  },

  // ---------------- sessions ----------------
  {
    key: "user_sessions",
    table: "user_sessions",
    module: "admin",
    entityType: "user_session",
    container: "map",
    pk: "sid",
    mapKey: (r) => String(r.sid),
    columns: {
      sid: "text",
      org_id: "text",
      user_id: "text",
      email: "text",
      created_at: "ts",
      last_seen_at: "ts",
      expires_at: "ts",
      ip: "text",
      user_agent: "text",
      remember: "bool",
      mfa_ok: "bool",
      revoked_at: "ts",
      revoked_by: "text",
      revoke_reason: "text",
    },
    fks: [{ column: "user_id", ref: "users", onDelete: "cascade" }],
    noAudit: true,
    label: (r) => s(r.email),
    source: "src/lib/auth/user-sessions.ts (sessions)",
  },
  {
    /**
     * Single-use invite / password-reset links (1.26.0). Only the SHA-256 of
     * the token is stored; the link itself goes out by email once.
     */
    key: "account_link_tokens",
    table: "account_link_tokens",
    module: "admin",
    entityType: "account_link_token",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      user_id: "text",
      purpose: "text",
      token_hash: "text",
      created_at: "ts",
      expires_at: "ts",
      used_at: "ts",
      created_by: "text",
    },
    fks: [{ column: "user_id", ref: "users", onDelete: "cascade" }],
    uniques: [["token_hash"]],
    noAudit: true,
    redact: ["token_hash"],
    label: (r) => s(r.purpose),
    source: "src/lib/auth/account-links.ts",
  },

  // ---------------- secrets ----------------
  {
    key: "org_secrets",
    table: "org_secrets",
    module: "settings",
    entityType: "org_secret",
    container: "map",
    pk: "id",
    mapKey: (r) => String(r.id),
    columns: {
      id: "text",
      org_id: "text",
      name: "text",
      ciphertext: "text",
      iv: "text",
      tag: "text",
      key_version: "int",
      updated_at: "ts",
      updated_by: "text",
    },
    uniques: [["org_id", "name"]],
    redact: ["ciphertext", "iv", "tag"],
    label: (r) => s(r.name),
    source: "src/lib/secrets/store.ts (secrets, AES-256-GCM)",
  },

  {
    key: "org_settings",
    table: "org_settings",
    module: "settings",
    entityType: "org_settings",
    container: "map",
    pk: "org_id",
    mapKey: (r) => String(r.org_id),
    columns: {
      org_id: "text",
      display_name: "text",
      sidebar_color: "text",
      mfa_enabled: "bool",
      updated_at: "ts",
    },
    label: (r) => s(r.display_name) || "Organisation",
    source: "src/lib/org/settings-store.ts",
  },

  // ---------------- email ----------------
  {
    key: "email_settings",
    table: "email_settings",
    module: "settings",
    entityType: "email_settings",
    container: "map",
    pk: "org_id",
    mapKey: (r) => String(r.org_id),
    columns: {
      org_id: "text",
      provider: "text",
      from_name: "text",
      from_email: "text",
      reply_to: "text",
      smtp_host: "text",
      smtp_port: "float",
      smtp_username: "text",
      has_smtp_password: "bool",
      has_resend_api_key: "bool",
      fallback_provider: "text",
      enabled: "bool",
    },
    source: "src/lib/email/store.ts (settingsByOrg)",
  },
  {
    key: "email_messages",
    table: "email_messages",
    module: "email",
    entityType: "email_message",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      to_email: "text",
      to_name: "text",
      subject: "text",
      template_key: "text",
      html_body: "text",
      text_body: "text",
      status: "text",
      attempts: "int",
      max_attempts: "int",
      provider: "text",
      provider_message_id: "text",
      last_error: "text",
      scheduled_at: "ts",
      sent_at: "ts",
      meta: "json",
      created_at: "ts",
    },
    label: (r) => s(r.subject),
    source: "src/lib/email/store.ts (messages)",
  },

  // ---------------- events outbox ----------------
  {
    key: "domain_events",
    table: "domain_events",
    module: "events",
    entityType: "domain_event",
    container: "array",
    pk: "id",
    columns: {
      id: "text",
      org_id: "text",
      occurred_at: "ts",
      event_key: "text",
      entity_type: "text",
      entity_id: "text",
      project_id: "text",
      actor_id: "text",
      payload: "json",
      processed_at: "ts",
      attempts: "int",
      last_error: "text",
    },
    noAudit: true,
    source: "src/lib/events/store.ts (events)",
  },

  ...CONTRACT_ENTITY_SPECS,

  // ---------------- bookkeeping ----------------
  {
    key: "sequences",
    table: "sequences",
    module: "system",
    entityType: "sequence",
    container: "map",
    pk: "name",
    mapKey: (r) => String(r.name),
    columns: { name: "text", value: "bigint" },
    noAudit: true,
    source: "module-level counters (poSeq, rfiN, subN, coN, payN, codeSeq)",
  },
  {
    key: "seed_flags",
    table: "seed_flags",
    module: "system",
    entityType: "seed_flag",
    container: "map",
    pk: "name",
    mapKey: (r) => String(r.name),
    columns: { name: "text", seeded_at: "ts" },
    noAudit: true,
    source: "globalThis demo-seed flag + packages `seeded`",
  },
];

export const SPEC_BY_KEY = new Map(
  ENTITY_SPECS.map((spec) => [spec.key, spec])
);

/** Sibling arrays that map to child tables (3NF write model). */
export const PROMOTED_COLLECTION_KEYS = new Set(
  ENTITY_SPECS.flatMap((s) =>
    (s.children ?? []).flatMap((c) =>
      c.collectionKey ? [c.collectionKey] : []
    )
  )
);

export function specFor(key: string): EntitySpec {
  const spec = SPEC_BY_KEY.get(key);
  if (!spec) throw new Error(`Unknown persisted collection: ${key}`);
  return spec;
}
