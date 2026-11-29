"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  groupBySwimlane,
  type RoadmapItem,
} from "@/modules/roadmap/items";
import {
  barFractions,
  currentQuarterId,
  quarterWindow,
  shiftQuarter,
  type QuarterId,
} from "@/modules/roadmap/quarters";
import type { RoadmapSwimlane } from "@/modules/roadmap/schemas";
import { RoadmapCard } from "@/modules/roadmap/roadmap-card";

type Props = {
  items: RoadmapItem[];
  swimlane: RoadmapSwimlane;
  stakeholder: boolean;
  canEdit: boolean;
  onAssignQuarter: (
    item: RoadmapItem,
    quarter: QuarterId
  ) => void | Promise<void>;
};

export function QuarterlyBoard({
  items,
  swimlane,
  stakeholder,
  canEdit,
  onAssignQuarter,
}: Props) {
  const [anchor, setAnchor] = useState<QuarterId>(currentQuarterId());
  const [over, setOver] = useState<string | null>(null);
  const windowQs = useMemo(() => quarterWindow(anchor, 4), [anchor]);

  const labels = useMemo(() => {
    const project = new Map<string, string>();
    const team = new Map<string, string>();
    for (const item of items) {
      project.set(
        item.swimlane_project,
        `${item.project_code} · ${item.project_name}`
      );
      team.set(
        item.swimlane_team,
        item.owner_name ??
          (item.swimlane_team === "unassigned"
            ? "Unassigned"
            : item.swimlane_team)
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
        description="Place items on the horizons board or set a target quarter to see span bars here."
      />
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Previous quarter"
            onClick={() => setAnchor(shiftQuarter(anchor, -1).id)}
          >
            <ChevronLeft className="size-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label="Next quarter"
            onClick={() => setAnchor(shiftQuarter(anchor, 1).id)}
          >
            <ChevronRight className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setAnchor(currentQuarterId())}
          >
            Today
          </Button>
        </div>
        <p className="text-muted-foreground text-xs">
          {windowQs[0]?.label} – {windowQs[windowQs.length - 1]?.label}
        </p>
      </div>

      <div className="border-border overflow-x-auto rounded-none border">
        <div className="min-w-[720px]">
          <div
            className="border-border grid border-b"
            style={{
              gridTemplateColumns: `minmax(9rem,12rem) repeat(${windowQs.length}, minmax(8rem,1fr))`,
            }}
          >
            <div className="bg-muted/30 p-2 text-xs font-semibold">Lane</div>
            {windowQs.map((q) => (
              <div
                key={q.id}
                data-testid={`roadmap-quarter-${q.id}`}
                className="border-border bg-muted/30 border-l p-2 text-center text-xs font-semibold"
              >
                {q.label}
              </div>
            ))}
          </div>

          {lanes.map((lane) => (
            <div
              key={lane.key}
              className="border-border border-b last:border-b-0"
            >
              <div
                className="grid"
                style={{
                  gridTemplateColumns: `minmax(9rem,12rem) repeat(${windowQs.length}, minmax(8rem,1fr))`,
                }}
              >
                <div className="text-foreground p-2 text-sm font-medium">
                  {lane.label || "All"}
                </div>
                {windowQs.map((q) => {
                  const dropKey = `${lane.key}:${q.id}`;
                  const cellItems = lane.items.filter(
                    (item) => item.target_quarter === q.id
                  );
                  return (
                    <div
                      key={q.id}
                      className={cn(
                        "border-border flex min-h-24 flex-col gap-1 border-l p-1",
                        over === dropKey && "bg-primary/5"
                      )}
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
                          const item = lane.items.find(
                            (i) =>
                              i.id === payload.id && i.kind === payload.kind
                          );
                          if (!item) return;
                          void onAssignQuarter(item, q.id);
                        } catch {
                          /* ignore */
                        }
                      }}
                    >
                      {cellItems.map((item) => (
                        <RoadmapCard
                          key={`${item.kind}:${item.id}`}
                          item={item}
                          stakeholder={stakeholder}
                          draggable={canEdit}
                          compact
                        />
                      ))}
                    </div>
                  );
                })}
              </div>

              <div className="border-border relative mx-2 mb-2 ml-[12rem] h-7">
                {lane.items.map((item) => {
                  const frac = barFractions({
                    start: item.start_date,
                    end: item.end_date,
                    target_quarter: item.target_quarter,
                    window: windowQs,
                  });
                  if (!frac) return null;
                  return (
                    <div
                      key={`bar-${item.kind}-${item.id}`}
                      title={item.title}
                      className={cn(
                        "absolute top-1 h-4 rounded-none opacity-85",
                        item.at_risk || item.health === "amber"
                          ? "bg-health-at-risk"
                          : item.health === "red"
                            ? "bg-health-delayed"
                            : "bg-primary"
                      )}
                      style={{
                        left: `${frac.left * 100}%`,
                        width: `${frac.width * 100}%`,
                      }}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
