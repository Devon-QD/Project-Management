import { isoDay, tzDateIso } from "@/lib/schedule/progress";
import { listLocalUsers } from "@/lib/auth/local-users";
import { queueEmail } from "@/lib/email/send";
import { publicAppUrl } from "@/lib/install/config";
import { getProject, listProjectMembers } from "@/modules/projects/store";
import { dayToIso } from "@/modules/schedule/gantt-model";
import { buildProjectReport, weekOf } from "@/modules/reports/build";
import { renderReportEmailHtml } from "@/modules/reports/email";
import { generateNarrative } from "@/modules/reports/narrative";
import {
  listRuns,
  listSchedules,
  recordRun,
  updateRun,
  upsertWeeklySchedule,
  type ScheduledReport,
} from "@/modules/reports/store";

export function appBaseUrl() {
  return publicAppUrl();
}

export function reportUrl(projectId: string, runId: string) {
  return `${appBaseUrl()}/projects/${projectId}/reports?run=${runId}`;
}

/** Active project-team members' e-mail addresses (deduplicated). */
export function projectTeamEmails(projectId: string): string[] {
  const users = listLocalUsers();
  const emails = new Set<string>();
  for (const m of listProjectMembers(projectId)) {
    const u = users.find((x) => x.id === m.user_id);
    if (u && u.status !== "deactivated" && u.email) emails.add(u.email.toLowerCase());
  }
  return [...emails].sort();
}

/** % complete from earlier saved full reports, for the S-curve history. */
export function reportHistory(projectId: string) {
  return listRuns(projectId)
    .filter((r) => r.data && r.as_of)
    .map((r) => ({ date: r.as_of!, pct: r.data!.summary.pctComplete }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .filter((h, i, all) => i === all.length - 1 || all[i + 1]!.date !== h.date);
}

export type PreparedProjectReport = {
  projectId: string;
  period: { from: string; to: string };
  generatedBy: { id: string; name: string };
  scheduleId?: string | null;
  regeneratedFrom?: string | null;
  notes: string;
  data: ReturnType<typeof buildProjectReport>;
  narrative: string;
  title: string;
};

/** Build the snapshot in memory. Does not write a report run. */
export function prepareProjectReport(input: {
  projectId: string;
  period: { from: string; to: string };
  generatedBy: { id: string; name: string };
  scheduleId?: string | null;
  regeneratedFrom?: string | null;
  notes?: string;
}): PreparedProjectReport {
  const project = getProject(input.projectId);
  if (!project) throw new Error("Project not found");
  const data = buildProjectReport({
    projectId: project.id,
    period: input.period,
    generatedBy: input.generatedBy.name,
    history: reportHistory(project.id),
  });
  const earlier = listRuns(project.id).filter((r) => r.data);
  data.reportNo = Math.max(earlier.length, ...earlier.map((r) => r.data!.reportNo ?? 0)) + 1;
  const narrative = generateNarrative(data);
  return {
    projectId: project.id,
    period: input.period,
    generatedBy: input.generatedBy,
    scheduleId: input.scheduleId ?? null,
    regeneratedFrom: input.regeneratedFrom ?? null,
    notes: input.notes ?? "",
    data,
    narrative,
    title: `Project report — ${project.name} (${input.period.from} to ${input.period.to})`,
  };
}

/** Irreversible write of a prepared snapshot. */
export function commitPreparedProjectReport(prepared: PreparedProjectReport) {
  const run = recordRun({
    schedule_id: prepared.scheduleId ?? null,
    kind: "project_report",
    project_id: prepared.projectId,
    title: prepared.title,
    html: "",
    emailed_to: [],
    period_start: prepared.period.from,
    period_end: prepared.period.to,
    as_of: prepared.data.asOf,
    generated_by: prepared.generatedBy.id,
    generated_by_name: prepared.generatedBy.name,
    narrative: prepared.narrative,
    notes: prepared.notes,
    text_updated_at: null,
    text_updated_by: null,
    regenerated_from: prepared.regeneratedFrom ?? null,
    data: prepared.data,
  });
  updateRun(run.id, {
    html: renderReportEmailHtml(prepared.data, {
      narrative: prepared.narrative,
      reportUrl: reportUrl(prepared.projectId, run.id),
    }),
  });
  return run;
}

export function createProjectReportRun(input: {
  projectId: string;
  period: { from: string; to: string };
  generatedBy: { id: string; name: string };
  scheduleId?: string | null;
  regeneratedFrom?: string | null;
  notes?: string;
}) {
  return commitPreparedProjectReport(prepareProjectReport(input));
}

/** Previous Monday–Sunday week relative to `now` (America/Port_of_Spain). */
export function previousWeek(now = new Date()) {
  const thisWeek = weekOf(tzDateIso(now));
  const from = isoDay(thisWeek.from) - 7;
  return { from: dayToIso(from), to: dayToIso(from + 6) };
}

export function ensureWeeklySchedule(orgId: string, projectId: string, enabled = true) {
  return upsertWeeklySchedule({
    org_id: orgId,
    project_id: projectId,
    recipients: projectTeamEmails(projectId),
    enabled,
  });
}

/**
 * Generate last week's report for one schedule and e-mail the project team.
 * Recipients are refreshed from the team on every run.
 */
export async function runWeeklySchedule(schedule: ScheduledReport, now = new Date()) {
  if (!getProject(schedule.project_id)) return { ok: false as const, error: "project_missing" };
  schedule.recipients = projectTeamEmails(schedule.project_id);
  const run = createProjectReportRun({
    projectId: schedule.project_id,
    period: previousWeek(now),
    generatedBy: { id: "system", name: "Scheduled weekly report" },
    scheduleId: schedule.id,
  });
  const emailed: string[] = [];
  for (const to of schedule.recipients) {
    await queueEmail({
      org_id: schedule.org_id,
      to_email: to,
      subject: `Weekly report — ${run.data?.project.name ?? run.title}`,
      html: run.html,
      template_key: "project_report_weekly",
    });
    emailed.push(to);
  }
  updateRun(run.id, { emailed_to: emailed });
  return { ok: true as const, run, emailed };
}

/** Every enabled schedule whose project still exists. */
export function enabledSchedules() {
  return listSchedules().filter((s) => s.enabled && getProject(s.project_id));
}
