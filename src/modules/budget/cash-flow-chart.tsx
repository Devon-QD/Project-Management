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

function areaFromLine(line: string, xFirst: number, xLast: number, yBase: number) {
  if (!line) return "";
  return `${line}L${xLast.toFixed(1)},${yBase.toFixed(1)}L${xFirst.toFixed(1)},${yBase.toFixed(1)}Z`;
}

function Key({
  className,
  dash,
  children,
}: {
  className: string;
  dash?: string;
  children: React.ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="18" height="6" aria-hidden className="shrink-0">
        <line x1="0" x2="18" y1="3" y2="3" className={className} strokeWidth={2.5} strokeDasharray={dash} />
      </svg>
      {children}
    </span>
  );
}

export function CashFlowChart({
  points,
  className,
  monthLabel = (iso) => `${iso.slice(5, 7)}/${iso.slice(2, 4)}`,
}: {
  points: CashFlowPoint[];
  className?: string;
  /** How the axis writes a month. */
  monthLabel?: (iso: string) => string;
}) {
  if (!points.length) {
    return (
      <p className="text-muted-foreground text-sm">
        No budget or PO dates yet, so there is no cash-flow curve.
      </p>
    );
  }
  const W = 640;
  const H = 236;
  const m = { l: 54, r: 16, t: 14, b: 30 };
  const d0 = isoDay(points[0]!.date);
  const d1 = Math.max(isoDay(points[points.length - 1]!.date), d0 + 1);
  const hasScheduled = points.some((p) => (p.scheduled ?? 0) > 0);
  const max = niceMax(
    Math.max(
      ...points.flatMap((p) => [p.planned, p.committed, p.actual, p.scheduled ?? 0]),
      1
    )
  );
  const x = (iso: string) =>
    m.l + ((isoDay(iso) - d0) / (d1 - d0)) * (W - m.l - m.r);
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const yBase = y(0);
  const x0 = x(points[0]!.date);
  const x1 = points.length === 1 ? W - m.r : x(points[points.length - 1]!.date);
  // One month has no line to join up: draw its value level across the chart.
  const single = points.length === 1;
  const path = (key: Exclude<keyof CashFlowPoint, "date">) =>
    single
      ? `M${x0.toFixed(1)},${y(points[0]![key] ?? 0).toFixed(1)}L${x1.toFixed(1)},${y(points[0]![key] ?? 0).toFixed(1)}`
      : points
      .map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p[key] ?? 0).toFixed(1)}`)
      .join("");
  const planned = path("planned");
  const committed = path("committed");
  const actual = path("actual");
  const scheduled = hasScheduled ? path("scheduled") : "";
  return (
    <figure className={className} data-testid="cash-flow-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Cash-flow: planned budget, ${hasScheduled ? "scheduled cost, " : ""}committed POs, actual cost`}
        className="h-auto w-full overflow-visible"
      >
        {ticks(0, max, 5).map((v) => (
          <g key={v}>
            <line
              x1={m.l}
              x2={W - m.r}
              y1={y(v)}
              y2={y(v)}
              className="stroke-border"
              strokeOpacity={0.55}
            />
            <text
              x={m.l - 8}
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
            x={single ? (x0 + x1) / 2 : x(p.date)}
            y={H - 10}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {monthLabel(p.date)}
          </text>
        ))}
        <path
          d={areaFromLine(planned, x0, x1, yBase)}
          className="fill-muted-foreground"
          fillOpacity={0.12}
        />
        <path
          d={areaFromLine(committed, x0, x1, yBase)}
          className="fill-primary"
          fillOpacity={0.1}
        />
        <path
          d={areaFromLine(actual, x0, x1, yBase)}
          className="fill-primary"
          fillOpacity={0.18}
        />
        <path d={planned} className="fill-none stroke-muted-foreground stroke-2" strokeDasharray="6 3" />
        <path
          d={committed}
          className="fill-none stroke-primary stroke-2"
          strokeDasharray="6 4"
          strokeOpacity={0.85}
        />
        {scheduled ? (
          <path
            d={scheduled}
            className="fill-none stroke-chart-5 stroke-[2.5]"
            data-testid="cash-flow-scheduled"
          />
        ) : null}
        <path d={actual} className="fill-none stroke-primary stroke-[2.5]" />
      </svg>
      <figcaption className="text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs">
        <Key className="stroke-muted-foreground" dash="6 3">
          Planned (budget)
        </Key>
        {hasScheduled ? (
          <Key className="stroke-chart-5">Scheduled cost (resources × rates)</Key>
        ) : null}
        <Key className="stroke-primary" dash="6 4">
          Committed (PO dates)
        </Key>
        <Key className="stroke-primary">Actual (cost)</Key>
      </figcaption>
    </figure>
  );
}
