import { formatMoney } from "@/lib/format";
import { isoDay } from "@/lib/schedule/progress";
import type { CashFlowPoint } from "@/modules/budget/cash-flow";

function ticks(lo: number, hi: number, n: number) {
  if (hi <= lo) return [lo];
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round(lo + ((hi - lo) * i) / (n - 1)));
  return [...new Set(out)];
}

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

const compact = (n: number) => formatMoney(n, "TTD", { compact: true });

export function CashFlowChart({
  points,
  className,
}: {
  points: CashFlowPoint[];
  className?: string;
}) {
  if (!points.length) {
    return (
      <p className="text-muted-foreground text-sm">
        No budget or PO dates yet, so there is no cash-flow curve.
      </p>
    );
  }
  const W = 640;
  const H = 220;
  const m = { l: 48, r: 14, t: 10, b: 26 };
  const d0 = isoDay(points[0]!.date);
  const d1 = Math.max(isoDay(points[points.length - 1]!.date), d0 + 1);
  const max = niceMax(
    Math.max(...points.flatMap((p) => [p.planned, p.committed, p.actual]), 1)
  );
  const x = (iso: string) =>
    m.l + ((isoDay(iso) - d0) / (d1 - d0)) * (W - m.l - m.r);
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const path = (key: keyof CashFlowPoint) =>
    points
      .map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p[key] as number).toFixed(1)}`)
      .join("");
  return (
    <figure className={className} data-testid="cash-flow-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Cash-flow: planned budget, committed POs, actual cost"
        className="h-auto w-full"
      >
        {ticks(0, max, 5).map((v) => (
          <g key={v}>
            <line
              x1={m.l}
              x2={W - m.r}
              y1={y(v)}
              y2={y(v)}
              className="stroke-border"
            />
            <text
              x={m.l - 6}
              y={y(v) + 3}
              textAnchor="end"
              className="fill-muted-foreground text-[10px]"
            >
              {compact(v)}
            </text>
          </g>
        ))}
        {points.map((p) => (
          <text
            key={p.date}
            x={x(p.date)}
            y={H - 8}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {p.date.slice(5, 7)}/{p.date.slice(2, 4)}
          </text>
        ))}
        <path d={path("planned")} className="fill-none stroke-muted-foreground stroke-2" />
        <path
          d={path("committed")}
          className="fill-none stroke-primary stroke-2"
          strokeDasharray="6 4"
        />
        <path d={path("actual")} className="fill-none stroke-primary stroke-2 opacity-80" />
      </svg>
      <figcaption className="text-muted-foreground mt-2 flex flex-wrap gap-3 text-xs">
        <span>Planned (budget)</span>
        <span>Committed (PO dates)</span>
        <span>Actual (cost)</span>
      </figcaption>
    </figure>
  );
}
