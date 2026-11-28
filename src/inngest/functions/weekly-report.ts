import { inngest } from "@/inngest/client";
import { getSchedule } from "@/modules/reports/store";
import { enabledSchedules, runWeeklySchedule } from "@/modules/reports/runner";

/**
 * Monday 07:00 America/Port_of_Spain ≈ 11:00 UTC (AST UTC-4).
 * Cron uses UTC: 0 11 * * 1. Runs every enabled project schedule; the
 * `reports/weekly.run` event runs a single schedule by id.
 */
export const weeklyProgressReport = inngest.createFunction(
  {
    id: "weekly-progress-report",
    name: "Weekly project report email",
    triggers: [{ cron: "0 11 * * 1" }, { event: "reports/weekly.run" }],
  },
  async ({ event, step }) => {
    const data = (event?.data ?? {}) as { schedule_id?: unknown };
    const requested = typeof data.schedule_id === "string" ? data.schedule_id : null;
    const ids = await step.run("list-schedules", async () =>
      requested ? [requested] : enabledSchedules().map((s) => s.id)
    );
    const results: { schedule_id: string; ok: boolean; emailed: number }[] = [];
    for (const id of ids) {
      const res = await step.run(`run-${id}`, async () => {
        const schedule = getSchedule(id);
        if (!schedule?.enabled && !requested) return { ok: false, emailed: 0 };
        if (!schedule) return { ok: false, emailed: 0 };
        const out = await runWeeklySchedule(schedule);
        return { ok: out.ok, emailed: out.ok ? out.emailed.length : 0 };
      });
      results.push({ schedule_id: id, ...res });
    }
    return { ok: true, schedules: results.length, results };
  }
);
