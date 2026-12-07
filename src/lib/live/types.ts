export const LIVE_TOPICS = [
  "schedule",
  "procurement",
  "field",
  "budget",
  "my-work",
  "project",
  /**
   * Meeting notes (1.14.0). Only the notes pane listens: an autosave every
   * second or so must not refresh the Gantt, Tasks or Documents page under
   * everyone else on the project.
   */
  "notes",
] as const;

export type LiveTopic = (typeof LIVE_TOPICS)[number];

export type LiveEvent = {
  seq: number;
  orgId: string | null;
  projectId: string | null;
  topic: LiveTopic;
  entityType: string;
  entityId: string | null;
  actorId: string | null;
};

export const LIVE_CHANNEL = "pm_tu_live";

const COLLECTION_TOPIC: Record<string, LiveTopic> = {
  projects: "project",
  project_members: "project",
  project_handover_notes: "project",
  tasks: "schedule",
  task_dependencies: "schedule",
  task_checklist_items: "schedule",
  task_comments: "schedule",
  task_date_changes: "schedule",
  task_status_events: "schedule",
  task_status_updates: "schedule",
  input_requests: "schedule",
  task_recurrences: "schedule",
  procurement_packages: "procurement",
  purchase_requests: "procurement",
  purchase_request_items: "procurement",
  purchase_orders: "procurement",
  purchase_order_lines: "procurement",
  po_task_links: "procurement",
  deliveries: "procurement",
  approvals: "procurement",
  budget_lines: "budget",
  cost_entries: "budget",
  forecast_lines: "budget",
  daily_logs: "field",
  timesheet_entries: "field",
  site_photos: "field",
  rfis: "field",
  submittals: "field",
  punch_items: "field",
  inspections: "field",
  meetings: "field",
  drawing_pins: "field",
  notifications: "my-work",
  mentions: "my-work",
  inbox_acks: "my-work",
  in_record_alerts: "my-work",
  user_sessions: "my-work",
  // Identity (name/roles) — LISTEN must refresh resident `users` on other workers.
  users: "my-work",
  meeting_notes: "notes",
  meeting_note_task_links: "notes",
};

/** Topics whose events stay out of My Work and page refreshes. */
export const PANE_ONLY_TOPICS: readonly LiveTopic[] = ["notes"];

export const TOPIC_COLLECTION_KEYS: Record<LiveTopic, readonly string[]> = {
  schedule: [
    "tasks",
    "task_comments",
    "task_dependencies",
    "task_checklist_items",
    "task_date_changes",
    "task_status_events",
    "task_status_updates",
    "task_risk_episodes",
    "input_requests",
    "task_recurrences",
    "projects",
  ],
  procurement: [
    "procurement_packages",
    "purchase_requests",
    "purchase_request_items",
    "purchase_orders",
    "purchase_order_lines",
    "po_task_links",
    "deliveries",
    "approvals",
    "projects",
  ],
  field: [
    "daily_logs",
    "timesheet_entries",
    "site_photos",
    "rfis",
    "submittals",
    "punch_items",
    "inspections",
    "meetings",
    "drawing_pins",
    "projects",
  ],
  budget: ["budget_lines", "forecast_lines", "cost_entries", "projects"],
  "my-work": [
    "tasks",
    "task_comments",
    "purchase_requests",
    "purchase_orders",
    "approvals",
    "rfis",
    "submittals",
    "punch_items",
    "inspections",
    "daily_logs",
    "notifications",
    "mentions",
    "input_requests",
    "inbox_acks",
    "projects",
    "user_sessions",
    "users",
  ],
  project: ["projects", "project_members", "project_handover_notes"],
  notes: ["meeting_notes", "meeting_note_task_links", "projects"],
};

export function topicFromCollection(key: string): LiveTopic | null {
  return COLLECTION_TOPIC[key] ?? null;
}

export function projectIdFromRow(
  row: Record<string, unknown> | null | undefined,
  projectField?: string
): string | null {
  if (!row) return null;
  const field = projectField ?? "project_id";
  const value = row[field];
  return typeof value === "string" && value ? value : null;
}

export function orgIdFromRow(row: Record<string, unknown> | null | undefined) {
  const value = row?.org_id;
  return typeof value === "string" && value ? value : null;
}

export function parseLiveEvent(raw: unknown): LiveEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const topic = o.topic;
  if (typeof topic !== "string" || !LIVE_TOPICS.includes(topic as LiveTopic)) {
    return null;
  }
  const seq = Number(o.seq);
  if (!Number.isFinite(seq) || seq < 1) return null;
  return {
    seq,
    orgId: typeof o.orgId === "string" ? o.orgId : null,
    projectId: typeof o.projectId === "string" ? o.projectId : null,
    topic: topic as LiveTopic,
    entityType: typeof o.entityType === "string" ? o.entityType : "record",
    entityId: typeof o.entityId === "string" ? o.entityId : null,
    actorId: typeof o.actorId === "string" ? o.actorId : null,
  };
}

export const CONFLICT_ERROR = "conflict";

export const CONFLICT_MESSAGE =
  "Someone else changed this. Reload to see their version — your save was not applied, so we do not overwrite their dates.";
