"use server";

import { z } from "zod";

import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import {
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import { canViewProject } from "@/lib/permissions/project-acl";
import { requireSession } from "@/modules/auth/actions";
import { queueEmail } from "@/lib/email/send";
import { processMentions } from "@/modules/mentions/service";
import { getProject } from "@/modules/projects/store";
import {
  discardReportDraft,
  readReportDraft,
  writeReportDraft,
} from "@/modules/reports/drafts";
import { renderReportEmailHtml } from "@/modules/reports/email";
import { summarizeGenerateProgress } from "@/modules/reports/generate-progress";
import { generateNarrative } from "@/modules/reports/narrative";
import {
  commitPreparedProjectReport,
  ensureWeeklySchedule,
  prepareProjectReport,
  previousWeek,
  projectTeamEmails,
  reportUrl,
} from "@/modules/reports/runner";
import { resolveLiveReportRun } from "@/modules/reports/resolve-run";
import { getSchedule, listSchedules, updateRun } from "@/modules/reports/store";
import { commitBeforeReply } from "@/lib/persistence/request";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const periodSchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((p) => p.from <= p.to, "Start must be on or before end");

async function manage() {
  const session = await requireSession();
  try {
    await requirePermission(session, "reports.manage");
  } catch (e) {
    if (e instanceof PermissionDeniedError) return { session, denied: true as const };
    throw e;
  }
  return { session, denied: false as const };
}

export async function prepareProjectReportAction(
  projectId: string,
  period: { from: string; to: string }
) {
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  await reloadSqlCollections(
    new Set([
      "master_schedules",
      "master_schedule_members",
      "master_interface_links",
      "daily_logs",
      "site_photos",
      "documents",
      "document_task_links",
      "rfis",
      "submittals",
      "tasks",
      "task_recurrences",
      // At-risk reasons and At risk / Blocked episodes (1.11, 1.46).
      "task_status_updates",
      "task_risk_episodes",
      "budget_lines",
      "cost_entries",
      "purchase_orders",
    ])
  );
  if (!getProject(projectId) || !canViewProject(session, projectId)) {
    return { ok: false as const, error: "Project not found" };
  }
  const parsed = periodSchema.safeParse(period);
  if (!parsed.success) return { ok: false as const, error: "Choose a valid period" };
  const prepared = prepareProjectReport({
    projectId,
    period: parsed.data,
    generatedBy: { id: session.sub, name: session.full_name },
  });
  const token = writeReportDraft(prepared);
  return {
    ok: true as const,
    token,
    progress: summarizeGenerateProgress(prepared.data),
  };
}

/** New snapshot with the same period, carrying over edited notes. */
export async function prepareRegenerateReportAction(runId: string) {
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  const prev = await resolveLiveReportRun(runId);
  if (
    !prev ||
    !getProject(prev.project_id) ||
    !canViewProject(session, prev.project_id)
  ) {
    return { ok: false as const, error: "Report not found" };
  }
  const period =
    prev.period_start && prev.period_end
      ? { from: prev.period_start, to: prev.period_end }
      : null;
  if (!period) return { ok: false as const, error: "Legacy report has no period" };
  const prepared = prepareProjectReport({
    projectId: prev.project_id,
    period,
    generatedBy: { id: session.sub, name: session.full_name },
    regeneratedFrom: prev.id,
    notes: prev.notes ?? "",
  });
  const token = writeReportDraft(prepared);
  return {
    ok: true as const,
    token,
    progress: summarizeGenerateProgress(prepared.data),
  };
}

export async function commitPreparedReportAction(token: string) {
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  const prepared = readReportDraft(token);
  if (!prepared) return { ok: false as const, error: "Generate was cancelled" };
  if (prepared.generatedBy.id !== session.sub) {
    discardReportDraft(token);
    return { ok: false as const, error: "Generate was cancelled" };
  }
  if (
    !getProject(prepared.projectId) ||
    !canViewProject(session, prepared.projectId)
  ) {
    discardReportDraft(token);
    return { ok: false as const, error: "Project not found" };
  }
  const run = commitPreparedProjectReport(prepared);
  discardReportDraft(token);
  await flushPersistence(null);
  return { ok: true as const, runId: run.id, projectId: run.project_id };
}

export async function discardPreparedReportAction(token: string) {
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  const prepared = readReportDraft(token);
  if (prepared && prepared.generatedBy.id !== session.sub) {
    return { ok: false as const, error: "Generate was cancelled" };
  }
  discardReportDraft(token);
  return { ok: true as const };
}

/** @deprecated UI uses prepare + commit so cancel cannot leave a saved run. */
export async function generateProjectReportAction(
  projectId: string,
  period: { from: string; to: string }
) {
  const prepared = await prepareProjectReportAction(projectId, period);
  if (!prepared.ok) return prepared;
  return commitPreparedReportAction(prepared.token);
}

/** @deprecated UI uses prepare + commit so cancel cannot leave a saved run. */
export async function regenerateReportAction(runId: string) {
  const prepared = await prepareRegenerateReportAction(runId);
  if (!prepared.ok) return prepared;
  return commitPreparedReportAction(prepared.token);
}

export async function saveReportTextAction(
  runId: string,
  input: { narrative: string; notes: string }
) {
  const { session, denied } = await manage();
  if (denied) return { ok: false as const, error: "Missing reports.manage" };
  const run = await resolveLiveReportRun(runId);
  if (
    !run?.data ||
    !getProject(run.project_id) ||
    !canViewProject(session, run.project_id)
  ) {
    return { ok: false as const, error: "Report not found" };
  }
  const parsed = z
    .object({ narrative: z.string().max(20_000), notes: z.string().max(20_000) })
    .safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "Text is too long" };
  const updated = updateRun(runId, {
    narrative: parsed.data.narrative,
    notes: parsed.data.notes,
    text_updated_at: new Date().toISOString(),
    text_updated_by: session.full_name,
  })!;
  updateRun(runId, {
    html: renderReportEmailHtml(run.data, {
      narrative: parsed.data.narrative,
      reportUrl: reportUrl(run.project_id, run.id),
    }),
  });
  await processMentions({
    session,
    source_type: "report",
    source_id: run.id,
    source_label: `${getProject(run.project_id)?.name ?? "Project"} · ${run.period_start ?? ""} – ${run.period_end ?? ""}`,
    text: `${parsed.data.narrative}\n\n${parsed.data.notes}`,
    project_id: run.project_id,
    requiredPermission: "reports.view",
  });
  await commitBeforeReply(session);
  return {
    ok: true as const,
    text_updated_at: updated.text_updated_at!,
    text_updated_by: updated.text_updated_by!,
  };
}

export async function generatedNarrativeAction(runId: string) {
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  const run = await resolveLiveReportRun(runId);
  if (
    !run?.data ||
    !getProject(run.project_id) ||
    !canViewProject(session, run.project_id)
  ) {
    return { ok: false as const, error: "Report not found" };
  }
  return { ok: true as const, narrative: generateNarrative(run.data) };
}

export async function setWeeklyScheduleAction(projectId: string, enabled: boolean) {
  const { session, denied } = await manage();
  if (denied) return { ok: false as const, error: "Missing reports.manage" };
  if (!getProject(projectId) || !canViewProject(session, projectId)) {
    return { ok: false as const, error: "Project not found" };
  }
  const schedule = ensureWeeklySchedule(session.org_id, projectId, enabled);
  return { ok: true as const, schedule };
}

export async function prepareWeeklyNowAction(projectId: string) {
  const { session, denied } = await manage();
  if (denied) return { ok: false as const, error: "Missing reports.manage" };
  if (!getProject(projectId) || !canViewProject(session, projectId)) {
    return { ok: false as const, error: "Project not found" };
  }
  const emails = projectTeamEmails(projectId);
  if (!emails.length)
    return { ok: false as const, error: "No project team members with an e-mail address." };
  const schedule =
    listSchedules(projectId).find((s) => s.kind === "project_report" || s.kind === "weekly_progress") ??
    ensureWeeklySchedule(session.org_id, projectId, false);
  const prepared = prepareProjectReport({
    projectId,
    period: previousWeek(),
    generatedBy: { id: session.sub, name: session.full_name },
    scheduleId: schedule.id,
  });
  const token = writeReportDraft(prepared);
  return {
    ok: true as const,
    token,
    progress: summarizeGenerateProgress(prepared.data, { recipients: emails.length }),
  };
}

export async function commitWeeklyNowAction(token: string) {
  const { session, denied } = await manage();
  if (denied) return { ok: false as const, error: "Missing reports.manage" };
  const prepared = readReportDraft(token);
  if (!prepared) return { ok: false as const, error: "Generate was cancelled" };
  if (prepared.generatedBy.id !== session.sub) {
    discardReportDraft(token);
    return { ok: false as const, error: "Generate was cancelled" };
  }
  const schedule = prepared.scheduleId ? getSchedule(prepared.scheduleId) : null;
  const run = commitPreparedProjectReport(prepared);
  discardReportDraft(token);
  const recipients = projectTeamEmails(prepared.projectId);
  const emailed: string[] = [];
  if (schedule) {
    for (const to of recipients) {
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
  }
  await flushPersistence(null);
  return { ok: true as const, runId: run.id, emailed };
}

export async function runWeeklyNowAction(projectId: string) {
  const prepared = await prepareWeeklyNowAction(projectId);
  if (!prepared.ok) return prepared;
  return commitWeeklyNowAction(prepared.token);
}
