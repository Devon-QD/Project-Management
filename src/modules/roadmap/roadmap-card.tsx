"use client";

import Link from "next/link";
import { Diamond } from "lucide-react";

import { HealthBadge } from "@/components/health-badge";
import {
  ProgressFill,
  healthTone,
  kpiHealthToKey,
} from "@/components/progress-fill";
import { AtRiskBadge } from "@/modules/tasks/at-risk-badge";
import { cn } from "@/lib/utils";
import type { RoadmapItem } from "@/modules/roadmap/items";
import { statusLabel } from "@/lib/status-label";

type Props = {
  item: RoadmapItem;
  stakeholder: boolean;
  draggable: boolean;
  compact?: boolean;
  onDragStart?: (item: RoadmapItem) => void;
};

export function RoadmapCard({
  item,
  stakeholder,
  draggable,
  compact,
  onDragStart,
}: Props) {
  const health = kpiHealthToKey(item.health);

  return (
    <article
      draggable={draggable}
      onDragStart={(e) => {
        if (!draggable) return;
        e.dataTransfer.setData(
          "application/x-pm-tu-roadmap",
          JSON.stringify({
            id: item.id,
            kind: item.kind,
            version: item.version,
          })
        );
        e.dataTransfer.effectAllowed = "move";
        onDragStart?.(item);
      }}
      data-testid={`roadmap-card-${item.kind}-${item.id}`}
      className={cn(
        "border-border bg-card flex flex-col gap-2 rounded-lg border p-3 text-left shadow-none",
        draggable && "cursor-grab active:cursor-grabbing",
        compact && "p-2"
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <Link
            href={item.href}
            className="text-foreground hover:text-primary line-clamp-2 text-sm font-semibold"
          >
            {item.milestone ? (
              <Diamond
                className="text-accent mr-1 inline size-3.5 align-[-2px]"
                aria-hidden
              />
            ) : null}
            {item.title}
          </Link>
          {item.kind === "task" || !stakeholder ? (
            <p className="text-muted-foreground mt-0.5 truncate text-xs">
              {item.project_code}
              {!stakeholder && item.wbs_code ? ` · ${item.wbs_code}` : null}
            </p>
          ) : (
            <p className="text-muted-foreground mt-0.5 truncate text-xs">
              {item.project_code}
            </p>
          )}
        </div>
        {item.at_risk ? <AtRiskBadge compact /> : null}
      </div>

      <ProgressFill
        value={item.progress}
        tone={healthTone(item.health)}
        layout="inline"
        showLabel
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <HealthBadge health={health} className="text-xs" />
        {item.owner_name ? (
          <span className="text-muted-foreground truncate">
            {item.owner_name}
          </span>
        ) : (
          <span className="text-muted-foreground">Unassigned</span>
        )}
        {item.target_quarter ? (
          <span className="text-muted-foreground">{item.target_quarter}</span>
        ) : null}
        {!stakeholder && item.status ? (
          <span className="text-muted-foreground capitalize">
            {statusLabel(item.status)}
          </span>
        ) : null}
      </div>
    </article>
  );
}
