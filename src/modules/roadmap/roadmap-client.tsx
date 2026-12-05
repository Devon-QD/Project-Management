"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { moveRoadmapItemAction } from "@/modules/roadmap/actions";
import { HorizonsBoard } from "@/modules/roadmap/horizons-board";
import type { RoadmapItem } from "@/modules/roadmap/items";
import { QuarterlyBoard } from "@/modules/roadmap/quarterly-board";
import type { QuarterId } from "@/modules/roadmap/quarters";
import {
  ROADMAP_MODES,
  ROADMAP_SWIMLANES,
  type RoadmapMode,
  type RoadmapSwimlane,
} from "@/modules/roadmap/schemas";
import type { RoadmapHorizon } from "@/modules/tasks/store";

type Props = {
  scope: "org" | "project";
  projectId: string | null;
  initialItems: RoadmapItem[];
  canEdit: boolean;
  stakeholderDefault: boolean;
};

export function RoadmapClient({
  scope,
  projectId,
  initialItems,
  canEdit,
  stakeholderDefault,
}: Props) {
  const [items, setItems] = useState(initialItems);
  const [mode, setMode] = useState<RoadmapMode>("horizons");
  const [swimlane, setSwimlane] = useState<RoadmapSwimlane>(
    scope === "org" ? "none" : "team"
  );
  const [stakeholder, setStakeholder] = useState(stakeholderDefault);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const writeEnabled = canEdit && !stakeholder;

  const ganttHintHref = useMemo(() => {
    if (!projectId) return null;
    return `/projects/${projectId}/schedule?zoom=quarter`;
  }, [projectId]);

  const workloadHintHref = useMemo(() => {
    if (!projectId) return null;
    return `/projects/${projectId}/tasks/workload?grain=quarter`;
  }, [projectId]);

  function applyLocal(
    item: RoadmapItem,
    patch: Partial<Pick<RoadmapItem, "roadmap_horizon" | "target_quarter" | "version">>
  ) {
    setItems((list) =>
      list.map((row) =>
        row.id === item.id && row.kind === item.kind
          ? { ...row, ...patch }
          : row
      )
    );
  }

  function moveHorizon(item: RoadmapItem, horizon: RoadmapHorizon | null) {
    const prev = {
      roadmap_horizon: item.roadmap_horizon,
      version: item.version,
    };
    applyLocal(item, { roadmap_horizon: horizon, version: item.version + 1 });
    start(async () => {
      const res = await moveRoadmapItemAction({
        kind: item.kind,
        id: item.id,
        version: item.version,
        roadmap_horizon: horizon,
      });
      if (!res.ok) {
        applyLocal(item, prev);
        setMessage(res.message ?? res.error);
        return;
      }
      if (res.kind === "project" && res.project) {
        applyLocal(item, {
          roadmap_horizon: res.project.roadmap_horizon ?? null,
          target_quarter: res.project.target_quarter ?? null,
          version: res.project.version,
        });
      } else if (res.kind === "task" && res.task) {
        applyLocal(item, {
          roadmap_horizon: res.task.roadmap_horizon ?? null,
          target_quarter: res.task.target_quarter ?? null,
          version: res.task.version,
        });
      }
      setMessage(
        horizon
          ? `Moved to ${horizon[0]!.toUpperCase()}${horizon.slice(1)}`
          : "Moved to Backlog"
      );
    });
  }

  function assignQuarter(item: RoadmapItem, quarter: QuarterId) {
    const prev = {
      target_quarter: item.target_quarter,
      version: item.version,
    };
    applyLocal(item, {
      target_quarter: quarter,
      version: item.version + 1,
    });
    start(async () => {
      const res = await moveRoadmapItemAction({
        kind: item.kind,
        id: item.id,
        version: item.version,
        roadmap_horizon: item.roadmap_horizon,
        target_quarter: quarter,
      });
      if (!res.ok) {
        applyLocal(item, prev);
        setMessage(res.message ?? res.error);
        return;
      }
      if (res.kind === "project" && res.project) {
        applyLocal(item, {
          roadmap_horizon: res.project.roadmap_horizon ?? null,
          target_quarter: res.project.target_quarter ?? null,
          version: res.project.version,
        });
      } else if (res.kind === "task" && res.task) {
        applyLocal(item, {
          roadmap_horizon: res.task.roadmap_horizon ?? null,
          target_quarter: res.task.target_quarter ?? null,
          version: res.task.version,
        });
      }
      setMessage(`Target ${quarter}`);
    });
  }

  return (
    <div className="flex flex-col gap-4" data-testid="roadmap-view">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {ROADMAP_MODES.map((m) => (
            <Button
              key={m}
              type="button"
              size="sm"
              variant={mode === m ? "default" : "outline"}
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
            >
              {m === "horizons" ? "Now / Next / Later" : "Quarterly"}
            </Button>
          ))}
          <span className="text-muted-foreground mx-1 hidden text-xs sm:inline">
            Swimlanes
          </span>
          {ROADMAP_SWIMLANES.map((s) => (
            <Button
              key={s}
              type="button"
              size="sm"
              variant={swimlane === s ? "secondary" : "ghost"}
              aria-pressed={swimlane === s}
              onClick={() => setSwimlane(s)}
            >
              {s === "none" ? "None" : s === "project" ? "Project" : "Team"}
            </Button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant={stakeholder ? "default" : "outline"}
            aria-pressed={stakeholder}
            onClick={() => setStakeholder((v) => !v)}
            data-testid="roadmap-stakeholder-toggle"
          >
            Stakeholder
          </Button>
          {ganttHintHref ? (
            <Link
              href={ganttHintHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Gantt · Quarter
            </Link>
          ) : null}
          {workloadHintHref ? (
            <Link
              href={workloadHintHref}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              Workload · Quarter
            </Link>
          ) : null}
        </div>
      </div>

      <p className="text-muted-foreground text-sm">
        Same projects and milestone tasks — no copied roadmap rows.
        {writeEnabled
          ? " Drag cards between horizons or onto a quarter."
          : stakeholder
            ? " Read-only stakeholder view hides internal noise."
            : " View only."}
        {pending ? " Saving…" : null}
      </p>

      {message ? (
        <p className="text-muted-foreground text-xs" role="status">
          {message}
        </p>
      ) : null}

      {mode === "horizons" ? (
        <HorizonsBoard
          items={items}
          swimlane={swimlane}
          stakeholder={stakeholder}
          canEdit={writeEnabled}
          onMove={moveHorizon}
        />
      ) : (
        <QuarterlyBoard
          items={items}
          swimlane={swimlane}
          stakeholder={stakeholder}
          canEdit={writeEnabled}
          onAssignQuarter={assignQuarter}
        />
      )}
    </div>
  );
}
