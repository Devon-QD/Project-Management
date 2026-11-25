"use client";

import { useMemo, useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CpmResult } from "@/lib/schedule/cpm";
import {
  getGanttAction,
  rescheduleTaskAction,
  saveBaselineAction,
} from "@/modules/schedule/actions";
import type { Baseline } from "@/modules/schedule/baselines";
import type { Task } from "@/modules/tasks/store";

type Props = {
  projectId: string;
  initialTasks: Task[];
  initialCpm: CpmResult[];
  initialBaselines: Baseline[];
  canEdit: boolean;
};

const DAY_PX = 18;

export function GanttView({
  projectId,
  initialTasks,
  initialCpm,
  initialBaselines,
  canEdit,
}: Props) {
  const [tasks, setTasks] = useState(initialTasks);
  const [cpm, setCpm] = useState(initialCpm);
  const [baselines, setBaselines] = useState(initialBaselines);
  const [pending, start] = useTransition();

  const cpmMap = useMemo(() => new Map(cpm.map((c) => [c.id, c])), [cpm]);
  const maxEf = Math.max(10, ...cpm.map((c) => c.ef));

  function refresh() {
    start(async () => {
      const data = await getGanttAction(projectId);
      setTasks(data.tasks);
      setCpm(data.cpm);
      setBaselines(data.baselines);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <Button
            type="button"
            size="sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await saveBaselineAction(projectId, `Baseline ${baselines.length + 1}`);
                if (res.ok) setBaselines((b) => [...b, res.baseline]);
              })
            }
          >
            Save baseline
          </Button>
        ) : null}
        <span className="text-muted-foreground text-xs">
          {baselines.length} baseline(s) · critical path in bold
        </span>
      </div>

      <div className="overflow-x-auto rounded-md border">
        <div
          className="relative min-w-full"
          style={{ width: Math.max(640, maxEf * DAY_PX + 220) }}
        >
          {tasks.map((task) => {
            const meta = cpmMap.get(task.id);
            const left = (meta?.es ?? 0) * DAY_PX + 200;
            const width = Math.max(DAY_PX, ((meta?.ef ?? 1) - (meta?.es ?? 0)) * DAY_PX);
            const critical = meta?.critical;
            return (
              <div
                key={task.id}
                className="relative flex h-10 items-center border-b text-sm"
              >
                <div className="absolute left-0 w-[200px] truncate px-2 text-xs">
                  {task.title}
                  {critical ? " ★" : ""}
                </div>
                <div
                  className={
                    critical
                      ? "bg-primary absolute h-6 rounded-sm"
                      : "bg-muted-foreground/40 absolute h-6 rounded-sm"
                  }
                  style={{ left, width }}
                  title={`ES ${meta?.es} EF ${meta?.ef} slack ${meta?.slack}`}
                />
                {canEdit ? (
                  <div className="absolute right-2 flex items-center gap-1">
                    <Input
                      type="date"
                      className="h-7 w-[140px] text-xs"
                      defaultValue={task.start_date ?? ""}
                      disabled={pending}
                      onChange={(e) => {
                        const start_date = e.target.value;
                        if (!start_date) return;
                        start(async () => {
                          const res = await rescheduleTaskAction({
                            taskId: task.id,
                            start_date,
                            version: task.version,
                          });
                          if (res.ok) refresh();
                        });
                      }}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
