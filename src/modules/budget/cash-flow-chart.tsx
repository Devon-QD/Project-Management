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
  const H = 236;
  const m = { l: 54, r: 16, t: 14, b: 30 };
  const d0 = isoDay(points[0]!.date);
  const d1 = Math.max(isoDay(points[points.length - 1]!.date), d0 + 1);
  const max = niceMax(
    Math.max(...points.flatMap((p) => [p.planned, p.committed, p.actual]), 1)
  );
  const x = (iso: string) =>
    m.l + ((isoDay(iso) - d0) / (d1 - d0)) * (W - m.l - m.r);
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const yBase = y(0);
  const path = (key: keyof CashFlowPoint) =>
    points
      .map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p[key] as number).toFixed(1)}`)
      .join("");
  const x0 = x(points[0]!.date);
  const x1 = x(points[points.length - 1]!.date);
  const planned = path("planned");
  const committed = path("committed");
  const actual = path("actual");
  return (
    <figure className={className} data-testid="cash-flow-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Cash-flow: planned budget, committed POs, actual cost"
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
            x={x(p.date)}
            y={H - 10}
            textAnchor="middle"
            className="fill-muted-foreground text-[10px]"
          >
            {p.date.slice(5, 7)}/{p.date.slice(2, 4)}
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
        <path d={actual} className="fill-none stroke-primary stroke-[2.5]" />
      </svg>
      <figcaption className="text-muted-foreground mt-3 flex flex-wrap gap-x-4 gap-y-2 text-xs">
        <span>Planned (budget)</span>
        <span>Committed (PO dates)</span>
        <span>Actual (cost)</span>
      </figcaption>
    </figure>
  );
}
