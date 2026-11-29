"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { acquireLiveHold } from "@/components/live/live-hold";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import {
  commitWeeklyNowAction,
  discardPreparedReportAction,
  prepareWeeklyNowAction,
  setWeeklyScheduleAction,
} from "@/modules/reports/actions";
import { pause, useGenerateLoad } from "@/modules/reports/generate-load";

const GENERATE_HOLD_GRACE_MS = 2500;

export function ReportSchedulePanel({
  projectId,
  enabled: initialEnabled,
  lastRunAt,
  team,
  canManage,
}: {
  projectId: string;
  enabled: boolean;
  lastRunAt: string | null;
  team: string[];
  canManage: boolean;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const gen = useGenerateLoad();

  return (
    <div className="space-y-2 text-sm">
      <p>
        <span className="font-semibold">{enabled ? "On" : "Off"}</span>
        <span className="text-muted-foreground">
          {" "}
          · Mondays 07:00 AST, last week&apos;s report to the project team
        </span>
      </p>
      <p className="text-muted-foreground text-xs">
        {team.length ? `Recipients: ${team.join(", ")}` : "No team members with an e-mail address."}
        {lastRunAt ? ` · Last sent ${formatDate(lastRunAt, { withTime: true })} AST` : ""}
      </p>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-none"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await setWeeklyScheduleAction(projectId, !enabled);
                if (res.ok) {
                  setEnabled(res.schedule.enabled);
                  setMsg(res.schedule.enabled ? "Weekly e-mail turned on." : "Weekly e-mail turned off.");
                } else setMsg(res.error);
              })
            }
          >
            {enabled ? "Turn off" : "Turn on"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="rounded-none"
            disabled={pending || !team.length}
            data-generate-schedule
            onClick={() => {
              setMsg(null);
              gen.begin();
              const release = acquireLiveHold();
              let released = false;
              const releaseNow = () => {
                if (released) return;
                released = true;
                release();
              };
              start(async () => {
                try {
                  const res = await prepareWeeklyNowAction(projectId);
                  if (gen.cancelledRef.current) {
                    if (res.ok) await discardPreparedReportAction(res.token);
                    releaseNow();
                    return;
                  }
                  if (!res.ok) {
                    gen.fail();
                    setMsg(res.error);
                    releaseNow();
                    return;
                  }
                  gen.showCounts(res.progress);
                  await pause(280);
                  if (gen.cancelledRef.current) {
                    await discardPreparedReportAction(res.token);
                    releaseNow();
                    return;
                  }
                  gen.lockWrite("email", res.progress);
                  const committed = await commitWeeklyNowAction(res.token);
                  if (!committed.ok) {
                    gen.fail();
                    setMsg(committed.error);
                    releaseNow();
                    return;
                  }
                  gen.close();
                  setMsg(`Sent last week's report to ${committed.emailed.length} recipient(s).`);
                  window.setTimeout(releaseNow, GENERATE_HOLD_GRACE_MS);
                  void router.push(`/projects/${projectId}/reports?run=${committed.runId}`);
                } catch {
                  releaseNow();
                  gen.fail();
                  setMsg("Could not send report");
                }
              });
            }}
          >
            Send now
          </Button>
        </div>
      ) : null}
      {msg ? (
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {msg}
        </p>
      ) : null}
      {gen.modal}
    </div>
  );
}
