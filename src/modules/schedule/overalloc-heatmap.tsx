"use client";

import { ChevronDown, ChevronRight } from "lucide-react";
import { useLayoutEffect, useMemo, type RefObject } from "react";

import {
  loadPercent,
  mondayOf,
  resourcePeaks,
  weeklyLoad,
  type OverallocResult,
} from "@/lib/schedule/overallocation";
import { cn } from "@/lib/utils";
import { formatDay } from "@/modules/schedule/gantt-model";
import { loadTone } from "@/modules/schedule/resources-drawer";

const ROW = 22;

function cellTone(peak: number) {
  if (peak > 2 + 1e-9) return "bg-red-700";
  if (peak > 1.5 + 1e-9) return "bg-red-500";
  if (peak > 1 + 1e-9) return "bg-amber-400";
  if (peak > 0.5) return "bg-emerald-400/70 dark:bg-emerald-500/60";
  return "bg-emerald-300/50 dark:bg-emerald-700/50";
}

const LEGEND = [
  { label: "≤100%", cls: "bg-emerald-400/70" },
  { label: "≤150%", cls: "bg-amber-400" },
  { label: "≤200%", cls: "bg-red-500" },
  { label: ">200%", cls: "bg-red-700" },
];

/**
 * Resource × week load under the Gantt, on the same timeline. Each cell is the
 * worst day of that week (assigned units ÷ max units), never capped at 100%.
 * Display only — it does not level the schedule.
 */
export function ResourceLoadStrip({
  result,
  org = false,
  open,
  onOpenChange,
  leftWidth,
  timelineWidth,
  x,
  px,
  rangeStart,
  rangeEnd,
  drawFrom = 0,
  drawTo = Number.POSITIVE_INFINITY,
  scrollRef,
  chartPane,
  activeResourceId,
  onResource,
}: {
  result: OverallocResult;
  org?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  leftWidth: number;
  timelineWidth: number;
  x: (day: number) => number;
  px: number;
  rangeStart: number;
  rangeEnd: number;
  /**
   * Timeline px to draw week cells in (the chart's horizontal window). Cells
   * outside stay undrawn: 350 resources over 29 years were 13,700 buttons.
   */
  drawFrom?: number;
  drawTo?: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  chartPane: RefObject<HTMLDivElement | null>;
  activeResourceId: string | null;
  onResource: (id: string | null, name?: string) => void;
}) {
  const peaks = useMemo(() => resourcePeaks(result), [result]);
  const weeks = useMemo(() => weeklyLoad(result), [result]);
  const overloaded = peaks.filter((p) => p.peak > 1 + 1e-9).length;

  // Start in step with the chart's horizontal scroll.
  useLayoutEffect(() => {
    if (open && scrollRef.current && chartPane.current) {
      scrollRef.current.scrollLeft = chartPane.current.scrollLeft;
    }
  }, [open, scrollRef, chartPane, leftWidth, timelineWidth]);

  if (!peaks.length) return null;
  const first = mondayOf(rangeStart);

  return (
    <section
      className="bg-background border"
      data-overalloc-heatmap
      data-overalloc-org={org ? "1" : undefined}
      data-testid="resource-load"
      aria-label={org ? "Org resource load" : "Resource load"}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1.5">
        <button
          type="button"
          className="flex items-center gap-1 text-sm font-semibold"
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
        >
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          {org ? "Org resource load" : "Resource load"}
        </button>
        <span
          className={cn("text-xs", overloaded ? "text-health-at-risk font-medium" : "text-muted-foreground")}
          data-overalloc-summary
        >
          {overloaded
            ? `${overloaded} of ${peaks.length} resource${peaks.length === 1 ? "" : "s"} overallocated`
            : `No overallocation · ${peaks.length} resource${peaks.length === 1 ? "" : "s"}`}
        </span>
        {open ? (
          <span className="text-muted-foreground ml-auto flex flex-wrap items-center gap-2 text-[10px]">
            {LEGEND.map((l) => (
              <span key={l.label} className="flex items-center gap-1">
                <span className={cn("inline-block size-2.5", l.cls)} aria-hidden />
                {l.label}
              </span>
            ))}
            <span className="hidden md:inline">· worst day per week · click a row to show its tasks</span>
          </span>
        ) : null}
      </div>
      {open ? (
        <div className="max-h-56 overflow-y-auto border-t" data-overalloc-peaks>
          <div className="flex">
            <ul className="shrink-0 border-r" style={{ width: leftWidth || 280 }}>
              {peaks.map((p) => {
                const active = activeResourceId === p.resourceId;
                return (
                  <li key={p.resourceId} style={{ height: ROW }}>
                    <button
                      type="button"
                      className={cn(
                        "hover:bg-muted flex h-full w-full items-center gap-2 px-2 text-left text-xs",
                        active && "bg-primary/10 font-semibold"
                      )}
                      aria-pressed={active}
                      title={`${p.name}: peak ${loadPercent(p.peak)}${p.overDays ? `, over capacity on ${p.overDays} day(s)` : ""}${p.overtimeCap ? ` · ${p.overtimeCap}` : ""}. Click to show its tasks.`}
                      data-overalloc-resource={p.resourceId}
                      onClick={() => onResource(active ? null : p.resourceId, p.name)}
                    >
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                      {p.overDays ? (
                        <span className="text-muted-foreground shrink-0 text-[10px] tabular-nums">
                          {p.overDays}d over
                        </span>
                      ) : null}
                      <span
                        className={cn("shrink-0 px-1 text-[10px] font-semibold tabular-nums", loadTone(p.peak))}
                        data-overalloc-peak={Math.round(p.peak * 100)}
                      >
                        {loadPercent(p.peak)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <div ref={scrollRef} className="min-w-0 flex-1 overflow-hidden">
              <div className="relative" style={{ width: timelineWidth, height: peaks.length * ROW }}>
                {peaks.map((p, i) => {
                  const byWeek = weeks.get(p.resourceId);
                  if (!byWeek) return null;
                  return [...byWeek.values()]
                    .filter((w) => w.week + 6 >= first && w.week <= rangeEnd)
                    .map((w) => {
                      const left = Math.max(0, x(w.week));
                      const right = Math.min(timelineWidth, x(w.week + 7));
                      if (right - left <= 0) return null;
                      if (right < drawFrom || left > drawTo) return null;
                      return (
                        <button
                          key={`${p.resourceId}:${w.week}`}
                          type="button"
                          tabIndex={-1}
                          className={cn(
                            "absolute border-r border-b border-white/60 dark:border-black/40",
                            cellTone(w.peak),
                            w.overtimeCap && "ring-2 ring-red-600 ring-inset",
                            activeResourceId && activeResourceId !== p.resourceId && "opacity-40"
                          )}
                          style={{ left, width: right - left, top: i * ROW, height: ROW }}
                          title={`${p.name} · week of ${formatDay(w.week)} · worst day ${loadPercent(w.peak)} (${w.units} of ${w.maxUnits} units)${w.overDays ? ` · ${w.overDays} day(s) over` : ""}${w.overtimeCap ? ` · ${w.overtimeCap}` : ""}`}
                          data-week-load={Math.round(w.peak * 100)}
                          onClick={() => onResource(p.resourceId, p.name)}
                        >
                          {right - left >= 40 ? (
                            <span
                              className={cn(
                                "block truncate px-0.5 text-[9px] leading-[22px] font-semibold tabular-nums",
                                w.peak > 1.5 ? "text-white" : "text-black/70"
                              )}
                            >
                              {loadPercent(w.peak)}
                            </span>
                          ) : null}
                        </button>
                      );
                    });
                })}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
