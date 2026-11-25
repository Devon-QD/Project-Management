import { randomUUID } from "node:crypto";

import type { ReportKind } from "@/modules/reports/engine";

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
  html: string;
  created_at: string;
  emailed_to: string[];
};

const schedules: ScheduledReport[] = [];
const runs: ReportRun[] = [];

export function listSchedules(projectId?: string) {
  return schedules.filter((s) =>
    projectId ? s.project_id === projectId : true
  );
}

export function upsertWeeklyProgressSchedule(input: {
  org_id: string;
  project_id: string;
  recipients: string[];
}) {
  const existing = schedules.find(
    (s) =>
      s.project_id === input.project_id && s.kind === "weekly_progress"
  );
  if (existing) {
    existing.recipients = input.recipients;
    existing.enabled = true;
    return existing;
  }
  const row: ScheduledReport = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    kind: "weekly_progress",
    cron: "0 7 * * 1", // Monday 07:00
    recipients: input.recipients,
    enabled: true,
    last_run_at: null,
  };
  schedules.push(row);
  return row;
}

export function recordRun(run: Omit<ReportRun, "id" | "created_at">) {
  const row: ReportRun = {
    ...run,
    id: randomUUID(),
    created_at: new Date().toISOString(),
  };
  runs.push(row);
  if (run.schedule_id) {
    const s = schedules.find((x) => x.id === run.schedule_id);
    if (s) s.last_run_at = row.created_at;
  }
  return row;
}

export function listRuns(projectId: string) {
  return runs.filter((r) => r.project_id === projectId).reverse();
}
