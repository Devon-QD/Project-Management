"use server";

import { queueEmail } from "@/lib/email/send";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { listLocalUsers } from "@/lib/auth/local-users";
import {
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { renderReportHtml, type ReportKind } from "@/modules/reports/engine";
import {
  listRuns,
  listSchedules,
  recordRun,
  upsertWeeklyProgressSchedule,
} from "@/modules/reports/store";
import { inngest } from "@/inngest/client";

export async function generateReportAction(
  kind: ReportKind,
  projectId?: string
) {
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  ensureDemoSeed();
  const pid = projectId ?? DEMO_PROJECT_ID;
  const { title, html } = renderReportHtml(kind, pid);
  const run = recordRun({
    schedule_id: null,
    kind,
    project_id: pid,
    title,
    html,
    emailed_to: [],
  });
  return { ok: true as const, run };
}

export async function scheduleWeeklyProgressAction(projectId?: string) {
  const session = await requireSession();
  try {
    await requirePermission(session, "reports.manage");
  } catch (e) {
    if (e instanceof PermissionDeniedError) {
      return { ok: false as const, error: "Missing reports.manage" };
    }
    throw e;
  }
  ensureDemoSeed();
  const pid = projectId ?? DEMO_PROJECT_ID;
  const recipients = listLocalUsers()
    .filter((u) =>
      ["Admin", "Project Manager"].includes(u.role_name)
    )
    .map((u) => u.email);
  const schedule = upsertWeeklyProgressSchedule({
    org_id: session.org_id,
    project_id: pid,
    recipients,
  });
  try {
    await inngest.send({
      name: "reports/weekly.scheduled",
      data: { schedule_id: schedule.id, project_id: pid },
    });
  } catch {
    // local without keys
  }
  return { ok: true as const, schedule };
}

export async function runScheduledWeeklyNowAction(projectId?: string) {
  const session = await requireSession();
  try {
    await requirePermission(session, "reports.manage");
  } catch (e) {
    if (e instanceof PermissionDeniedError) {
      return { ok: false as const, error: "Missing reports.manage" };
    }
    throw e;
  }
  ensureDemoSeed();
  const pid = projectId ?? DEMO_PROJECT_ID;
  let schedule = listSchedules(pid).find((s) => s.kind === "weekly_progress");
  if (!schedule) {
    const created = await scheduleWeeklyProgressAction(pid);
    if (!created.ok) return created;
    schedule = created.schedule;
  }
  const { title, html } = renderReportHtml("weekly_progress", pid);
  const emailed: string[] = [];
  for (const to of schedule.recipients) {
    await queueEmail({
      org_id: session.org_id,
      to_email: to,
      subject: title,
      html,
      template_key: "weekly_progress",
    });
    emailed.push(to);
  }
  const run = recordRun({
    schedule_id: schedule.id,
    kind: "weekly_progress",
    project_id: pid,
    title,
    html,
    emailed_to: emailed,
  });
  return { ok: true as const, run, emailed };
}

export async function listReportsMetaAction(projectId?: string) {
  const session = await requireSession();
  await requirePermission(session, "reports.view");
  ensureDemoSeed();
  const pid = projectId ?? DEMO_PROJECT_ID;
  return {
    schedules: listSchedules(pid),
    runs: listRuns(pid),
  };
}
