import { inngest } from "@/inngest/client";
import { listLocalUsers } from "@/lib/auth/local-users";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { queueEmail } from "@/lib/email/send";
import { renderReportHtml } from "@/modules/reports/engine";
import {
  listSchedules,
  recordRun,
  upsertWeeklyProgressSchedule,
} from "@/modules/reports/store";

/**
 * Monday 07:00 America/Port_of_Spain ≈ 11:00 UTC (AST UTC-4).
 * Cron uses UTC: 0 11 * * 1
 */
export const weeklyProgressReport = inngest.createFunction(
  {
    id: "weekly-progress-report",
    name: "Weekly progress PDF email",
    triggers: [
      { cron: "0 11 * * 1" },
      { event: "reports/weekly.scheduled" },
    ],
  },
  async ({ step }) => {
    const schedule = await step.run("ensure-schedule", async () => {
      const existing = listSchedules(DEMO_PROJECT_ID).find(
        (s) => s.kind === "weekly_progress"
      );
      if (existing) return existing;
      const recipients = listLocalUsers()
        .filter((u) =>
          ["Admin", "Project Manager"].includes(u.role_name)
        )
        .map((u) => u.email);
      return upsertWeeklyProgressSchedule({
        org_id: DEMO_ORG_ID,
        project_id: DEMO_PROJECT_ID,
        recipients,
      });
    });

    const report = await step.run("render", async () =>
      renderReportHtml("weekly_progress", schedule.project_id)
    );

    await step.run("email", async () => {
      for (const to of schedule.recipients) {
        await queueEmail({
          org_id: schedule.org_id,
          to_email: to,
          subject: report.title,
          html: report.html,
          template_key: "weekly_progress",
        });
      }
      recordRun({
        schedule_id: schedule.id,
        kind: "weekly_progress",
        project_id: schedule.project_id,
        title: report.title,
        html: report.html,
        emailed_to: schedule.recipients,
      });
    });

    return { ok: true, recipients: schedule.recipients.length };
  }
);
