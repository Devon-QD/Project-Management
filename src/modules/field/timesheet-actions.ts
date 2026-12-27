"use server";

import { z } from "zod";

import type { SessionPayload } from "@/lib/auth/session";
import { emitEvent } from "@/lib/events/emit";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { hasPermission, requirePermission } from "@/lib/permissions/check";
import { canViewProject, canWriteProject } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { getCostCode, listCostCodes } from "@/modules/budget/store";
import {
  lastTimesheetCostCode,
  postTimesheetCosts,
  removeTimesheetCosts,
} from "@/modules/budget/timesheet-costs";
import {
  addDays,
  addTimesheetEntry,
  deleteTimesheetEntry,
  getTimesheetEntry,
  listTimesheetEntries,
  setTimesheetStatus,
  timesheetTotals,
  updateTimesheetEntry,
  weekStart,
  type TimesheetEntry,
} from "@/modules/field/timesheets";
import { listTasks } from "@/modules/tasks/store";

const KEYS = new Set(["timesheet_entries"]);
const COST_KEYS = new Set(["timesheet_entries", "cost_entries", "budget_lines", "cost_codes"]);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const entrySchema = z.object({
  work_date: z.string().regex(ISO, "Pick a date."),
  kind: z.enum(["labour", "equipment"]),
  name: z.string().trim().min(1, "Enter a name, crew or plant item.").max(120),
  trade: z.string().trim().max(80).default(""),
  task_id: z.string().uuid().nullable().default(null),
  hours: z.coerce.number().min(0).max(24),
  overtime_hours: z.coerce.number().min(0).max(24).default(0),
  rate: z.coerce.number().min(0).max(100_000).nullable().default(null),
  notes: z.string().max(500).default(""),
});

export type TimesheetInput = {
  work_date: string;
  kind: "labour" | "equipment";
  name: string;
  trade: string;
  task_id: string | null;
  hours: number;
  overtime_hours: number;
  rate: number | null;
  notes: string;
};

/** Approving timesheets is a commercial decision: same key as editing the budget. */
function canApprove(session: SessionPayload, projectId: string) {
  return hasPermission(session, "budget.edit", { projectId }) && canWriteProject(session, projectId);
}

/** Site Staff edit only their own rows (field.edit is "own" scope for them). */
function canEditRow(session: SessionPayload, row: TimesheetEntry) {
  if (!canWriteProject(session, row.project_id)) return false;
  if (hasPermission(session, "field.edit", { projectId: row.project_id, scopeNeeded: "project" })) return true;
  return row.created_by_id === session.sub && hasPermission(session, "field.edit", { projectId: row.project_id, scopeNeeded: "own" });
}

function view(session: SessionPayload, rows: TimesheetEntry[]) {
  return rows.map((r) => ({ ...r, canEdit: r.status !== "approved" && canEditRow(session, r) }));
}

export type TimesheetRow = ReturnType<typeof view>[number];

export async function timesheetWeekAction(projectId: string, anyDayIso: string) {
  const session = await requireSession();
  await requirePermission(session, "field.view", { projectId });
  if (!canViewProject(session, projectId)) throw new Error("Project not found.");
  await reloadSqlCollections(KEYS);
  const from = weekStart(ISO.test(anyDayIso) ? anyDayIso : new Date().toISOString().slice(0, 10));
  const to = addDays(from, 6);
  const rows = listTimesheetEntries(projectId, { from, to });
  return {
    from,
    to,
    rows: view(session, rows),
    totals: timesheetTotals(rows),
    canCreate: canWriteProject(session, projectId) && hasPermission(session, "field.create", { projectId }),
    canApprove: canApprove(session, projectId),
    costCodes: canApprove(session, projectId)
      ? listCostCodes().map((c) => ({ id: c.id, label: `${c.code} · ${c.name}` }))
      : [],
    lastCostCode: canApprove(session, projectId) ? lastTimesheetCostCode(projectId) : "",
    tasks: listTasks(projectId)
      .filter((t) => !t.deleted_at)
      .map((t) => ({ id: t.id, title: t.title, wbs: t.wbs_code ?? null })),
  };
}

export async function addTimesheetEntriesAction(projectId: string, inputs: TimesheetInput[]) {
  const session = await requireSession();
  await requirePermission(session, "field.create", { projectId });
  if (!canWriteProject(session, projectId)) return { ok: false as const, error: "You cannot add to this project." };
  if (!inputs.length || inputs.length > 200) return { ok: false as const, error: "Add 1–200 rows at a time." };
  const parsed: z.output<typeof entrySchema>[] = [];
  for (const raw of inputs) {
    const p = entrySchema.safeParse(raw);
    if (!p.success) return { ok: false as const, error: p.error.issues[0]?.message ?? "Invalid row." };
    if (p.data.hours + p.data.overtime_hours <= 0) return { ok: false as const, error: "Enter hours worked." };
    parsed.push(p.data);
  }
  await reloadSqlCollections(KEYS);
  const taskIds = new Set(listTasks(projectId).map((t) => t.id));
  const rows = parsed.map((d) =>
    addTimesheetEntry({
      ...d,
      task_id: d.task_id && taskIds.has(d.task_id) ? d.task_id : null,
      org_id: session.org_id,
      project_id: projectId,
      created_by: session.full_name,
      created_by_id: session.sub,
    })
  );
  await flushPersistence(null);
  return { ok: true as const, rows: view(session, rows) };
}

export async function updateTimesheetEntryAction(id: string, input: TimesheetInput, expectedUpdatedAt?: string) {
  const session = await requireSession();
  await reloadSqlCollections(KEYS, { force: true });
  const row = getTimesheetEntry(id);
  if (!row) return { ok: false as const, error: "Entry not found." };
  await requirePermission(session, "field.edit", { projectId: row.project_id, scopeNeeded: "own" });
  if (!canEditRow(session, row)) return { ok: false as const, error: "You can only edit your own entries." };
  if (row.status === "approved") return { ok: false as const, error: "Approved entries are locked. Ask an approver to reopen it." };
  if (expectedUpdatedAt && row.updated_at !== expectedUpdatedAt) {
    return { ok: false as const, error: "conflict", message: "Someone changed this entry. Reload to see their version." };
  }
  const p = entrySchema.safeParse(input);
  if (!p.success) return { ok: false as const, error: p.error.issues[0]?.message ?? "Invalid row." };
  const updated = updateTimesheetEntry(id, p.data)!;
  await flushPersistence(null);
  return { ok: true as const, row: view(session, [updated])[0]! };
}

export async function deleteTimesheetEntryAction(id: string) {
  const session = await requireSession();
  await reloadSqlCollections(KEYS, { force: true });
  const row = getTimesheetEntry(id);
  if (!row) return { ok: true as const };
  if (!canEditRow(session, row) || row.status === "approved") {
    return { ok: false as const, error: "This entry cannot be deleted." };
  }
  deleteTimesheetEntry(id);
  await flushPersistence(null);
  return { ok: true as const };
}

/** submit: owner/editors · approve / reject / reopen: approvers only. */
export async function setTimesheetStatusAction(
  projectId: string,
  ids: string[],
  action: "submit" | "approve" | "reject" | "reopen",
  /** Approving: add the cost of the hours to this cost code. */
  costCodeId?: string | null
) {
  const session = await requireSession();
  await requirePermission(session, "field.view", { projectId });
  await reloadSqlCollections(COST_KEYS, { force: true });
  const rows = ids.map(getTimesheetEntry).filter((r): r is TimesheetEntry => !!r && r.project_id === projectId);
  let target: TimesheetEntry["status"];
  let allowed: TimesheetEntry[];
  if (action === "submit") {
    target = "submitted";
    allowed = rows.filter((r) => (r.status === "draft" || r.status === "rejected") && canEditRow(session, r));
  } else {
    if (!canApprove(session, projectId)) return { ok: false as const, error: "Only approvers can do that." };
    target = action === "approve" ? "approved" : action === "reject" ? "rejected" : "draft";
    allowed = rows.filter((r) =>
      action === "reopen" ? r.status === "approved" : r.status === "submitted" || (action === "approve" && r.status === "draft")
    );
  }
  const code = action === "approve" ? costCodeId || null : null;
  if (code && !getCostCode(code)) return { ok: false as const, error: "Choose a valid cost code." };
  const changed = setTimesheetStatus(allowed.map((r) => r.id), target, session.full_name);
  let cost = { posted: 0, unpriced: 0 };
  if (code) cost = postTimesheetCosts(changed, code);
  if (action === "reopen") removeTimesheetCosts(changed);
  if (changed.length) {
    await flushPersistence(null);
    await emitEvent({
      session,
      org_id: session.org_id,
      event_key: `timesheet.${target}`,
      entity_type: "timesheet_entry",
      entity_id: changed[0]!.id,
      project_id: projectId,
      payload: { count: changed.length },
    });
  }
  return { ok: true as const, rows: view(session, changed), skipped: ids.length - changed.length, cost };
}
