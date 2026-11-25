"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  generateReportAction,
  runScheduledWeeklyNowAction,
  scheduleWeeklyProgressAction,
} from "@/modules/reports/actions";
import type { ReportRun, ScheduledReport } from "@/modules/reports/store";

export function ReportsClient({
  projectId,
  initialSchedules,
  initialRuns,
  canManage,
}: {
  projectId: string;
  initialSchedules: ScheduledReport[];
  initialRuns: ReportRun[];
  canManage: boolean;
}) {
  const [runs, setRuns] = useState(initialRuns);
  const [schedules, setSchedules] = useState(initialSchedules);
  const [preview, setPreview] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await generateReportAction("weekly_progress", projectId);
              if (res.ok) {
                setRuns((r) => [res.run, ...r]);
                setPreview(res.run.html);
              }
            })
          }
        >
          Generate weekly progress
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await generateReportAction(
                "field_control_register",
                projectId
              );
              if (res.ok) {
                setRuns((r) => [res.run, ...r]);
                setPreview(res.run.html);
              }
            })
          }
        >
          Field control register
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const res = await generateReportAction("budget_summary", projectId);
              if (res.ok) {
                setRuns((r) => [res.run, ...r]);
                setPreview(res.run.html);
              }
            })
          }
        >
          Budget summary
        </Button>
        {canManage ? (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await scheduleWeeklyProgressAction(projectId);
                  if (res.ok) {
                    setSchedules((s) => {
                      const rest = s.filter((x) => x.id !== res.schedule.id);
                      return [...rest, res.schedule];
                    });
                    setMsg("Scheduled Monday 07:00 AST (cron 11:00 UTC).");
                  } else {
                    setMsg(res.error ?? "Could not schedule weekly email.");
                  }
                })
              }
            >
              Schedule weekly email
            </Button>
            <Button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await runScheduledWeeklyNowAction(projectId);
                  if (res.ok) {
                    setRuns((r) => [res.run, ...r]);
                    setPreview(res.run.html);
                    setMsg(`Emailed ${res.emailed.length} recipient(s) via stub queue.`);
                  } else {
                    setMsg(res.error ?? "Could not run weekly report.");
                  }
                })
              }
            >
              Run weekly now
            </Button>
          </>
        ) : null}
      </div>
      {msg ? <p className="text-muted-foreground text-sm">{msg}</p> : null}

      <section>
        <h2 className="mb-2 font-semibold">Schedules</h2>
        <ul className="text-sm">
          {schedules.length === 0 ? (
            <li className="text-muted-foreground">None yet.</li>
          ) : (
            schedules.map((s) => (
              <li key={s.id}>
                {s.kind} · cron {s.cron} · {s.recipients.join(", ")}
              </li>
            ))
          )}
        </ul>
      </section>

      {preview ? (
        <iframe
          title="Report preview"
          srcDoc={preview}
          className="h-96 w-full rounded-md border bg-white"
        />
      ) : null}

      <section>
        <h2 className="mb-2 font-semibold">Recent runs</h2>
        <ul className="divide-y rounded-md border text-sm">
          {runs.map((r) => (
            <li key={r.id} className="flex justify-between p-3">
              <button
                type="button"
                className="text-left hover:underline"
                onClick={() => setPreview(r.html)}
              >
                {r.title}
              </button>
              <span className="text-muted-foreground text-xs">
                {new Date(r.created_at).toLocaleString("en-TT", {
                  timeZone: "America/Port_of_Spain",
                })}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
