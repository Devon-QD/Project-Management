"use client";

import { useState } from "react";

import { formatDayMonth, formatIsoDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Labels are HTML beside a stretched plot, so they stay readable on a phone. */

const DAY = 86_400_000;
const dayOf = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY;

export type CurvePoint = { date: string; planned: number; actual: number | null };

export function ProgressCurve({
  points,
  today,
}: {
  points: CurvePoint[];
  today: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) {
    return (
      <p className="text-muted-foreground text-sm">
        Give tasks a start and finish date to see planned against actual progress.
      </p>
    );
  }
  const first = dayOf(points[0]!.date);
  const span = Math.max(1, dayOf(points.at(-1)!.date) - first);
  const x = (iso: string) => ((dayOf(iso) - first) / span) * 100;
  const line = (rows: { date: string; v: number }[]) =>
    rows.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(2)},${(100 - p.v).toFixed(2)}`).join("");
  const actual = points.flatMap((p) => (p.actual == null ? [] : [{ date: p.date, v: p.actual }]));
  const now = x(today);
  const at = hover == null ? null : points[hover]!;
  const latest = [...points].reverse().find((p) => p.actual != null) ?? null;
  const shown = at ?? latest;

  return (
    <figure data-testid="progress-curve">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="border-muted-foreground w-5 border-t-2 border-dashed" />
          Planned
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="w-5 border-t-[3px] border-[var(--brand)]" />
          Actual
        </span>
        {shown ? (
          <span className="text-muted-foreground ml-auto tabular-nums">
            {formatDayMonth(shown.date)}: planned {Math.round(shown.planned)}%
            {shown.actual != null ? `, actual ${Math.round(shown.actual)}%` : ""}
          </span>
        ) : null}
      </figcaption>
      <div className="flex gap-2">
        <div className="text-muted-foreground flex h-44 w-9 shrink-0 flex-col justify-between text-right text-xs tabular-nums">
          <span className="-translate-y-1/2">100%</span>
          <span>50%</span>
          <span className="translate-y-1/2">0%</span>
        </div>
        <div className="min-w-0 flex-1">
          <div
            className="border-input relative h-44 border-b border-l"
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const pct = ((e.clientX - box.left) / box.width) * 100;
              let best = 0;
              points.forEach((p, i) => {
                if (Math.abs(x(p.date) - pct) < Math.abs(x(points[best]!.date) - pct)) best = i;
              });
              setHover(best);
            }}
            onPointerLeave={() => setHover(null)}
          >
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
              role="img"
              aria-label={`Planned and actual progress from ${formatIsoDate(points[0]!.date)} to ${formatIsoDate(points.at(-1)!.date)}${
                latest
                  ? `. Latest: planned ${Math.round(latest.planned)}%, actual ${Math.round(latest.actual!)}%`
                  : ""
              }`}
            >
              <line x1="0" x2="100" y1="50" y2="50" stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              {now > 0 && now < 100 ? (
                <line x1={now} x2={now} y1="0" y2="100" stroke="var(--muted-foreground)" strokeWidth="1" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
              ) : null}
              <path d={line(points.map((p) => ({ date: p.date, v: p.planned })))} fill="none" stroke="var(--muted-foreground)" strokeWidth="2" strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
              <path d={line(actual)} fill="none" stroke="var(--brand)" strokeWidth="3" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              {at ? (
                <line x1={x(at.date)} x2={x(at.date)} y1="0" y2="100" stroke="var(--foreground)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              ) : null}
            </svg>
          </div>
          <div className="text-muted-foreground mt-1 flex justify-between text-xs tabular-nums">
            <span>{formatDayMonth(points[0]!.date)}</span>
            <span>{formatDayMonth(points.at(-1)!.date)}</span>
          </div>
        </div>
      </div>
    </figure>
  );
}

export function WorkforceBars({ days }: { days: { date: string; people: number }[] }) {
  if (!days.length) {
    return (
      <p className="text-muted-foreground text-sm">
        No site diary yet. The number on site shows here once a diary is filed.
      </p>
    );
  }
  const max = Math.max(1, ...days.map((d) => d.people));
  return (
    <figure data-testid="workforce-bars" aria-label="People on site by day, from the site diary">
      <ol className="flex h-44 gap-1">
        {days.map((d) => (
          <li
            key={d.date}
            title={`${formatIsoDate(d.date)}: ${d.people} on site`}
            className="flex min-w-0 max-w-12 flex-1 flex-col items-center justify-end gap-1"
          >
            <span className="text-xs tabular-nums">{d.people}</span>
            <span
              className={cn("w-full max-w-6 rounded-t bg-[var(--brand)]", d.people === 0 && "opacity-40")}
              // Fixed pixels: a percentage of a column with no height drew nothing.
              style={{ height: `${Math.max(2, Math.round((d.people / max) * 120))}px` }}
            />
            <span className="text-muted-foreground text-xs tabular-nums">
              {Number(d.date.slice(8, 10))}/{Number(d.date.slice(5, 7))}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}
