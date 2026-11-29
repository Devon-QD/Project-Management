import { randomUUID } from "node:crypto";

import { persistentArray, touch } from "@/lib/persistence/state";
import type { ProjectReportData } from "@/modules/reports/types";

/**
 * `project_report` is the full report (snapshot in `data`). The older
 * HTML-only kinds remain readable as legacy runs.
 */
export type ReportKind =
  | "project_report"
  | "weekly_progress"
  | "procurement_status"
  | "budget_summary"
  | "field_control_register";

export type ScheduledReport = {
  id: string;
  org_id: string;
  project_id: string;
  kind: ReportKind;
  cron: string;
  recipients: string[];
  enabled: boolean;
  last_run_at: string | null;
};

export type ReportRun = {
  id: string;
  schedule_id: string | null;
  kind: ReportKind;
  project_id: string;
  title: string;
  /** Email/summary HTML (all values escaped). Legacy runs: the whole report. */
  html: string;
  created_at: string;
  emailed_to: string[];
  period_start?: string | null;
  period_end?: string | null;
  as_of?: string | null;
  generated_by?: string | null;
  generated_by_name?: string | null;
  narrative?: string | null;
  notes?: string | null;
  text_updated_at?: string | null;
  text_updated_by?: string | null;
  regenerated_from?: string | null;
  data?: ProjectReportData | null;
};

const schedules: ScheduledReport[] = persistentArray<ScheduledReport>("report_schedules", () => []);
const runs: ReportRun[] = persistentArray<ReportRun>("report_runs", () => []);

export function listSchedules(projectId?: string) {
  return schedules.filter((s) => (projectId ? s.project_id === projectId : true));
}

export function getSchedule(id: string) {
  return schedules.find((s) => s.id === id) ?? null;
}

/** Monday 07:00 America/Port_of_Spain (= 11:00 UTC). */
export const WEEKLY_CRON = "0 7 * * 1";

export function upsertWeeklySchedule(input: {
  org_id: string;
  project_id: string;
  recipients: string[];
  enabled?: boolean;
}) {
  const existing = schedules.find(
    (s) =>
      s.project_id === input.project_id &&
      (s.kind === "project_report" || s.kind === "weekly_progress")
  );
  if (existing) {
    existing.kind = "project_report";
    existing.cron = WEEKLY_CRON;
    existing.recipients = input.recipients;
    existing.enabled = input.enabled ?? true;
    touch("report_schedules");
    return existing;
  }
  const row: ScheduledReport = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    kind: "project_report",
    cron: WEEKLY_CRON,
    recipients: input.recipients,
    enabled: input.enabled ?? true,
    last_run_at: null,
  };
  schedules.push(row);
  touch("report_schedules");
  return row;
}

export function recordRun(run: Omit<ReportRun, "id" | "created_at">) {
  const row: ReportRun = {
    ...run,
    id: randomUUID(),
    created_at: new Date().toISOString(),
  };
  runs.push(row);
  touch("report_runs");
  if (run.schedule_id) {
    const s = schedules.find((x) => x.id === run.schedule_id);
    if (s) {
      s.last_run_at = row.created_at;
      touch("report_schedules");
    }
  }
  return row;
}

export function getRun(id: string) {
  return runs.find((r) => r.id === id) ?? null;
}

export function updateRun(
  id: string,
  patch: Partial<Pick<ReportRun, "narrative" | "notes" | "text_updated_at" | "text_updated_by" | "emailed_to" | "html">>
) {
  const run = getRun(id);
  if (!run) return null;
  Object.assign(run, patch);
  touch("report_runs");
  return run;
}

export function listRuns(projectId: string) {
  return runs
    .filter((r) => r.project_id === projectId)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}
