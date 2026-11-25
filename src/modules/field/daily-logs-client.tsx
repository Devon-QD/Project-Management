"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createDailyLogAction } from "@/modules/field/actions";
import type { DailyLog } from "@/modules/field/daily-logs";

export function DailyLogsClient({
  projectId,
  initial,
  canEdit,
}: {
  projectId: string;
  initial: DailyLog[];
  canEdit: boolean;
}) {
  const [logs, setLogs] = useState(initial);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-6">
      {canEdit ? (
        <form
          className="grid max-w-lg gap-2 rounded-md border p-4"
          action={(fd) =>
            start(async () => {
              const res = await createDailyLogAction(fd);
              if (res.ok) setLogs((l) => [res.log, ...l]);
            })
          }
        >
          <input type="hidden" name="project_id" value={projectId} />
          <Input
            name="log_date"
            type="date"
            defaultValue={new Date().toISOString().slice(0, 10)}
          />
          <Input name="weather" placeholder="Weather" defaultValue="Fair" />
          <Input name="summary" placeholder="Summary" required />
          <Input name="workforce" type="number" defaultValue={12} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="copy_yesterday" />
            Copy from yesterday
          </label>
          <Button type="submit" disabled={pending}>
            Save daily log
          </Button>
        </form>
      ) : null}

      <ul className="divide-y rounded-md border">
        {logs.map((l) => (
          <li key={l.id} className="p-4 text-sm">
            <div className="font-medium">
              {l.log_date} · {l.weather}
              {l.temperature_c != null ? ` · ${l.temperature_c}°C` : ""}
            </div>
            <p className="text-muted-foreground mt-1">{l.summary}</p>
            <p className="text-muted-foreground text-xs">
              Workforce {l.workforce} · {l.created_by}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );
}
