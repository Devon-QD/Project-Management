"use client";

/**
 * Timeline header and calendar backdrop (1.25.0).
 *
 * Memoised and given only the cells near the viewport (gantt-viewport.ts),
 * so a 30-year programme at day zoom draws a few hundred header cells and
 * day shades instead of 30,000, and hovering, selecting or scrolling a few
 * rows never re-renders them.
 */
import { memo } from "react";

import { formatIsoDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dayToIso, type ScaleCell } from "@/modules/schedule/gantt-model";
import styles from "@/modules/schedule/gantt.module.css";

export type ChromeMilestone = { id: string; label: string; day: number };

type HeaderProps = {
  top: readonly ScaleCell[];
  bottom: readonly ScaleCell[];
  rangeStart: number;
  px: number;
  todayX: number;
  /** The project's status date (1.35): the end of that day; null = none set. */
  status?: { x: number; label: string } | null;
  height: number;
  /** "4h working (half day)" for a short day's title. */
  shortWords: (hours: number) => string;
};

export const GanttTimelineHeader = memo(function GanttTimelineHeader({
  top,
  bottom,
  rangeStart,
  px,
  todayX,
  status = null,
  height,
  shortWords,
}: HeaderProps) {
  const x = (day: number) => (day - rangeStart) * px;
  return (
    <div
      className="bg-background sticky top-0 z-30 border-b"
      style={{ height }}
      data-testid="gantt-timeline-header"
      data-gantt-header-cells={top.length + bottom.length}
    >
      <div className="absolute inset-x-0 top-0 h-6 border-b">
        {top.map((c) => (
          <div
            key={c.key}
            className="absolute inset-y-0 truncate border-l px-2 text-[11px] leading-6 font-semibold"
            style={{ left: x(c.start), width: c.days * px }}
          >
            {c.days * px >= 28 ? c.label : ""}
          </div>
        ))}
      </div>
      <div className="absolute inset-x-0 top-6 bottom-0">
        {bottom.map((c) => (
          <div
            key={c.key}
            className={cn(
              "absolute inset-y-0 flex items-center justify-center overflow-hidden border-l text-[10px] tabular-nums",
              c.weekend ? "bg-muted/60 text-muted-foreground" : "text-muted-foreground",
              c.shortHours != null && styles.shortDay,
              c.today && "text-primary font-extrabold"
            )}
            style={{ left: x(c.start), width: c.days * px }}
            title={
              c.shortHours != null
                ? `${formatIsoDate(dayToIso(c.start))}: ${shortWords(c.shortHours)}`
                : undefined
            }
          >
            {c.days * px >= 16 ? c.label : ""}
          </div>
        ))}
      </div>
      <div
        className="pointer-events-none absolute bottom-0 z-10 -translate-x-1/2"
        style={{ left: todayX }}
      >
        <span className="bg-primary text-primary-foreground relative mb-1 block px-1 text-[9px] leading-3 font-bold">
          TODAY
        </span>
      </div>
      {status ? (
        <div
          className="pointer-events-none absolute bottom-0 z-10 -translate-x-1/2"
          style={{ left: status.x }}
          data-testid="gantt-status-date-label"
          title={`Status date ${status.label}`}
        >
          <span className="relative mb-1 block bg-emerald-700 px-1 text-[9px] leading-3 font-bold text-white">
            STATUS
          </span>
        </div>
      ) : null}
    </div>
  );
});

type BackdropProps = {
  /** Non-working days near the viewport (sorted). */
  offDays: readonly number[];
  /** Hours zoom: the off-shift parts of working days near the viewport. */
  offShifts: readonly { start: number; days: number }[];
  /** Short working days near the viewport (day zoom only). */
  shortDays: readonly ScaleCell[];
  /** Grid lines: the bottom header cells near the viewport. */
  grid: readonly ScaleCell[];
  milestones: readonly ChromeMilestone[];
  rangeStart: number;
  px: number;
  todayX: number;
  /** The status date line (1.35): the end of that day; null = none set. */
  statusX?: number | null;
  width: number;
};

export const GanttTimelineBackdrop = memo(function GanttTimelineBackdrop({
  offDays,
  offShifts,
  shortDays,
  grid,
  milestones,
  rangeStart,
  px,
  todayX,
  statusX = null,
  width,
}: BackdropProps) {
  const x = (day: number) => (day - rangeStart) * px;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute top-0 bottom-0"
      style={{ left: 0, width }}
      data-testid="gantt-backdrop"
      data-gantt-backdrop-cells={offDays.length + offShifts.length + shortDays.length + grid.length}
    >
      {offDays.map((d) => (
        <span key={d} className="bg-muted/45 absolute inset-y-0" style={{ left: x(d), width: px }} />
      ))}
      {offShifts.map((b) => (
        <span
          key={`off-${b.start}`}
          className="bg-muted/45 absolute inset-y-0"
          style={{ left: x(b.start), width: b.days * px }}
          data-off-shift
        />
      ))}
      {shortDays.map((c) => (
        <span
          key={`short-${c.key}`}
          className={cn("absolute inset-y-0", styles.shortDay)}
          style={{ left: x(c.start), width: px }}
          data-short-day={dayToIso(c.start)}
          data-short-hours={c.shortHours}
        />
      ))}
      {grid.map((c) => (
        <span key={c.key} className="border-border/50 absolute inset-y-0 border-l" style={{ left: x(c.start) }} />
      ))}
      <span className="bg-primary absolute inset-y-0 z-[5] w-0.5 -translate-x-1/2" style={{ left: todayX }}>
        <span className="bg-primary absolute top-0 left-1/2 size-2 -translate-x-1/2" />
        <span className={cn("bg-primary absolute top-0 left-1/2 size-2 -translate-x-1/2", styles.todayPing)} />
      </span>
      {statusX != null ? (
        <span
          className="absolute inset-y-0 z-[5] w-0 -translate-x-1/2 border-l-2 border-dashed border-emerald-700"
          style={{ left: statusX }}
          data-testid="gantt-status-date-line"
        />
      ) : null}
      {milestones.map((m) => (
        <span
          key={m.id}
          title={m.label}
          className="absolute inset-y-0 z-[4] w-0.5 -translate-x-1/2 border-l border-dashed border-violet-600"
          style={{ left: x(m.day) + px / 2 }}
        />
      ))}
    </div>
  );
});
