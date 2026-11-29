"use client";

import { useMemo, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";
import {
  HORIZON_COLUMNS,
  groupBySwimlane,
  horizonBucket,
  type RoadmapItem,
} from "@/modules/roadmap/items";
import type { RoadmapSwimlane } from "@/modules/roadmap/schemas";
import { RoadmapCard } from "@/modules/roadmap/roadmap-card";
import type { RoadmapHorizon } from "@/modules/tasks/store";

type Props = {
  items: RoadmapItem[];
  swimlane: RoadmapSwimlane;
  stakeholder: boolean;
  canEdit: boolean;
  onMove: (
    item: RoadmapItem,
    horizon: RoadmapHorizon | null
  ) => void | Promise<void>;
};

export function HorizonsBoard({
  items,
  swimlane,
  stakeholder,
  canEdit,
  onMove,
}: Props) {
  const [over, setOver] = useState<string | null>(null);

  const labels = useMemo(() => {
    const project = new Map<string, string>();
    const team = new Map<string, string>();
    for (const item of items) {
      project.set(item.swimlane_project, `${item.project_code} · ${item.project_name}`);
      team.set(
        item.swimlane_team,
        item.owner_name ?? (item.swimlane_team === "unassigned" ? "Unassigned" : item.swimlane_team)
      );
    }
    return { project, team };
  }, [items]);

  const lanes = useMemo(
    () => groupBySwimlane(items, swimlane, labels),
    [items, swimlane, labels]
  );

  if (!items.length) {
    return (
      <EmptyState
        title="No roadmap items yet"
        description={
          canEdit
            ? "Drag projects (org view) or mark milestones on the schedule, then place them into Now / Next / Later."
            : "Nothing is placed on the roadmap yet."
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {lanes.map((lane) => (
        <section key={lane.key} className="flex flex-col gap-3">
          {lane.label ? (
            <h3 className="text-foreground text-sm font-semibold">
              {lane.label}
            </h3>
          ) : null}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {HORIZON_COLUMNS.map((col) => {
              const colItems = lane.items.filter(
                (i) => horizonBucket(i.roadmap_horizon) === col.key
              );
              const dropKey = `${lane.key}:${col.key}`;
              return (
                <div
                  key={col.key}
                  data-testid={`roadmap-horizon-${col.key}`}
                  onDragOver={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    setOver(dropKey);
                  }}
                  onDragLeave={() =>
                    setOver((cur) => (cur === dropKey ? null : cur))
                  }
                  onDrop={(e) => {
                    if (!canEdit) return;
                    e.preventDefault();
                    setOver(null);
                    const raw = e.dataTransfer.getData(
                      "application/x-pm-tu-roadmap"
                    );
                    if (!raw) return;
                    try {
                      const payload = JSON.parse(raw) as {
                        id: string;
                        kind: string;
                      };
                      const item = items.find(
                        (i) => i.id === payload.id && i.kind === payload.kind
                      );
                      if (!item) return;
                      const next =
                        col.key === "backlog"
                          ? null
                          : (col.key as RoadmapHorizon);
                      if (horizonBucket(item.roadmap_horizon) === col.key) {
                        return;
                      }
                      void onMove(item, next);
                    } catch {
                      /* ignore bad payload */
                    }
                  }}
                  className={cn(
                    "border-border bg-muted/20 flex min-h-48 flex-col gap-2 rounded-none border border-dashed p-2",
                    over === dropKey && "border-primary bg-primary/5"
                  )}
                >
                  <header className="flex items-center justify-between px-1">
                    <h4 className="text-foreground text-sm font-semibold">
                      {col.label}
                    </h4>
                    <span className="text-muted-foreground text-xs">
                      {colItems.length}
                    </span>
                  </header>
                  <div className="flex flex-col gap-2">
                    {colItems.map((item) => (
                      <RoadmapCard
                        key={`${item.kind}:${item.id}`}
                        item={item}
                        stakeholder={stakeholder}
                        draggable={canEdit}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
