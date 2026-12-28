"use client";

import { useState } from "react";

import { formatDayMonth, formatIsoDate, formatMoney } from "@/lib/format";
import type { IndicatorPoint } from "@/modules/budget/indicator-history";

const DAY = 86_400_000;
const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY;
const show = (n: number | null) => (n == null ? "—" : n.toFixed(2));

/** Colours checked for colour-blind readers on both themes; the dashes tell them apart too. */
const SERIES = [
  { key: "spi", label: "SPI", stroke: "stroke-[#2563eb] dark:stroke-[#3b82f6]", dash: undefined },
  { key: "spi_t", label: "SPI(t)", stroke: "stroke-[#0d9488]", dash: "7 4" },
  { key: "cpi", label: "CPI", stroke: "stroke-[#c2410c] dark:stroke-[#ea580c]", dash: "2 4" },
] as const;

/** Early figures can be huge (little cost posted yet); they are drawn at the top edge. */
const TOP = 2;

export function IndicatorTrend({ points }: { points: IndicatorPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length < 2) {
    return (
      <p className="text-muted-foreground text-sm">
        {points.length
          ? `First recorded on ${formatIsoDate(points[0]!.day)}. The trend shows from the second day.`
          : "SPI, SPI(t) and CPI are recorded once a day. Nothing has been recorded for this project yet."}
      </p>
    );
  }
  const first = dayOf(points[0]!.day);
  const span = Math.max(1, dayOf(points.at(-1)!.day) - first);
  const x = (iso: string) => ((dayOf(iso) - first) / span) * 100;
  const y = (v: number) => 100 - (Math.min(TOP, Math.max(0, v)) / TOP) * 100;
  // A day without a figure breaks the line.
  const path = (key: (typeof SERIES)[number]["key"]) => {
    let pen = false;
    return points
      .map((p) => {
        const v = p[key];
        if (v == null) {
          pen = false;
          return "";
        }
        const cmd = `${pen ? "L" : "M"}${x(p.day).toFixed(2)},${y(v).toFixed(2)}`;
        pen = true;
        return cmd;
      })
      .join("");
  };
  const at = points[hover ?? points.length - 1]!;
  const capped = points.some((p) => SERIES.some((s) => (p[s.key] ?? 0) > TOP));

  return (
    <figure data-testid="indicator-trend">
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
        {SERIES.map((s) => (
          <span key={s.key} className="flex items-center gap-1.5 tabular-nums">
            <svg aria-hidden width="22" height="6">
              <line x1="0" x2="22" y1="3" y2="3" className={s.stroke} strokeWidth="2.5" strokeDasharray={s.dash} />
            </svg>
            {s.label} {show(at[s.key])}
          </span>
        ))}
        <span className="text-muted-foreground ml-auto tabular-nums">{formatIsoDate(at.day)}</span>
      </figcaption>
      <div className="flex gap-2">
        <div aria-hidden className="text-muted-foreground flex h-44 w-9 shrink-0 flex-col justify-between text-right text-xs tabular-nums">
          <span className="-translate-y-1/2">2.00</span>
          <span>1.00</span>
          <span className="translate-y-1/2">0.00</span>
        </div>
        <div className="min-w-0 flex-1">
          <div
            className="border-input relative h-44 border-b border-l"
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const pct = ((e.clientX - box.left) / box.width) * 100;
              let best = 0;
              points.forEach((p, i) => {
                if (Math.abs(x(p.day) - pct) < Math.abs(x(points[best]!.day) - pct)) best = i;
              });
              setHover(best);
            }}
            onPointerLeave={() => setHover(null)}
          >
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full"
              role="img"
              aria-label={`SPI, SPI(t) and CPI from ${formatIsoDate(points[0]!.day)} to ${formatIsoDate(points.at(-1)!.day)}. The figures are in the table below.`}
            >
              <line x1="0" x2="100" y1="50" y2="50" stroke="var(--muted-foreground)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              {SERIES.map((s) => (
                <path key={s.key} d={path(s.key)} fill="none" className={s.stroke} strokeWidth="2.5" strokeDasharray={s.dash} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
              ))}
              {hover != null ? (
                <line x1={x(at.day)} x2={x(at.day)} y1="0" y2="100" stroke="var(--foreground)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              ) : null}
            </svg>
          </div>
          <div className="text-muted-foreground mt-1 flex justify-between text-xs tabular-nums">
            <span>{formatDayMonth(points[0]!.day)}</span>
            <span>{formatDayMonth(points.at(-1)!.day)}</span>
          </div>
        </div>
      </div>
      <p className="text-muted-foreground mt-2 text-xs">
        1.00 is on plan; below it is behind or over cost.
        {capped ? " Figures above 2.00 are drawn at the top." : ""}
      </p>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer">Show the last {Math.min(31, points.length)} recorded days</summary>
        <div className="mt-2 max-h-72 overflow-auto">
          <table className="w-full text-right tabular-nums">
            <thead className="text-muted-foreground text-xs">
              <tr>
                <th className="py-1 pr-3 text-left font-medium">Date</th>
                <th className="px-2 font-medium">Complete</th>
                {SERIES.map((s) => (
                  <th key={s.key} className="px-2 font-medium">{s.label}</th>
                ))}
                <th className="pl-2 font-medium">EAC</th>
              </tr>
            </thead>
            <tbody>
              {points.slice(-31).reverse().map((p) => (
                <tr key={p.day} className="border-t">
                  <td className="py-1 pr-3 text-left whitespace-nowrap">{formatIsoDate(p.day)}</td>
                  <td className="px-2">{p.pct_earned.toFixed(1)}%</td>
                  {SERIES.map((s) => (
                    <td key={s.key} className="px-2">{show(p[s.key])}</td>
                  ))}
                  <td className="pl-2 whitespace-nowrap">{p.eac == null ? "—" : formatMoney(p.eac)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
