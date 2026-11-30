import { randomUUID } from "node:crypto";

import { persistGlobal, persistentArray } from "@/lib/persistence/state";

import {
  type TimesheetEntry,
  type TimesheetStatus,
  type TimesheetWrite,
} from "@/modules/field/timesheet-math";

export * from "@/modules/field/timesheet-math";

const entries: TimesheetEntry[] = persistentArray<TimesheetEntry>(
  "timesheet_entries",
  () => []
);

function kick() {
  persistGlobal().kick?.();
}

const live = (e: TimesheetEntry) => !e.deleted_at;

export function listTimesheetEntries(
  projectId: string,
  range?: { from: string; to: string }
) {
  return entries
    .filter(
      (e) =>
        e.project_id === projectId &&
        live(e) &&
        (!range || (e.work_date >= range.from && e.work_date <= range.to))
    )
    .sort(
      (a, b) =>
        a.work_date.localeCompare(b.work_date) ||
        a.kind.localeCompare(b.kind) ||
        a.name.localeCompare(b.name)
    );
}

export function getTimesheetEntry(id: string) {
  const e = entries.find((x) => x.id === id);
  return e && live(e) ? e : null;
}


export function addTimesheetEntry(
  input: TimesheetWrite & {
    org_id: string;
    project_id: string;
    created_by: string;
    created_by_id: string;
  }
): TimesheetEntry {
  const now = new Date().toISOString();
  const row: TimesheetEntry = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    work_date: input.work_date,
    kind: input.kind,
    name: input.name.trim().slice(0, 120),
    trade: input.trade.trim().slice(0, 80),
    task_id: input.task_id,
    hours: input.hours,
    overtime_hours: input.overtime_hours,
    rate: input.rate,
    notes: input.notes.trim().slice(0, 500),
    status: "draft",
    created_by: input.created_by,
    created_by_id: input.created_by_id,
    approved_by: null,
    approved_at: null,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  entries.push(row);
  kick();
  return row;
}

export function updateTimesheetEntry(id: string, patch: Partial<TimesheetWrite>) {
  const e = getTimesheetEntry(id);
  if (!e) return null;
  Object.assign(e, patch, { updated_at: new Date().toISOString() });
  if (e.status === "rejected") e.status = "draft";
  kick();
  return e;
}

export function setTimesheetStatus(
  ids: string[],
  status: TimesheetStatus,
  actor: string
) {
  const now = new Date().toISOString();
  const changed: TimesheetEntry[] = [];
  for (const id of ids) {
    const e = getTimesheetEntry(id);
    if (!e || e.status === status) continue;
    e.status = status;
    e.updated_at = now;
    if (status === "approved") {
      e.approved_by = actor;
      e.approved_at = now;
    } else if (status === "draft" || status === "rejected") {
      e.approved_by = null;
      e.approved_at = null;
    }
    changed.push(e);
  }
  if (changed.length) kick();
  return changed;
}

export function deleteTimesheetEntry(id: string) {
  const e = getTimesheetEntry(id);
  if (!e) return null;
  e.deleted_at = new Date().toISOString();
  e.updated_at = e.deleted_at;
  kick();
  return e;
}

