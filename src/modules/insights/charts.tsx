import { formatDayMonth, formatIsoDate } from "@/lib/format";
import {
  CFD_BOARD_STATUSES,
  CFD_STATUS_COLOR,
  CFD_STATUS_LABEL,
  type BurnupPoint,
  type CfdPoint,
  type WeeklyThroughput,
} from "@/modules/insights/types";

function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

function tickAnchor(i: number, n: number) {
  return n > 1 && i === 0 ? "start" : n > 1 && i === n - 1 ? "end" : "middle";
}

/** Every few weeks and the last one, with room between the last two. */
function showWeek(i: number, n: number) {
  const step = Math.ceil(n / 6);
  return i === n - 1 || (i % step === 0 && n - 1 - i >= step);
}

export function ThroughputBars({ weekly }: { weekly: WeeklyThroughput[] }) {
  if (!weekly.length) {
    return <p className="text-muted-foreground text-sm">No weekly samples yet.</p>;
  }
  const W = 640;
  const H = 180;
  const m = { l: 36, r: 12, t: 10, b: 28 };
  const max = niceMax(Math.max(...weekly.map((w) => w.completions), 1));
  const gap = 4;
  const inner = W - m.l - m.r;
  const barW = Math.max(2, (inner - gap * (weekly.length - 1)) / weekly.length);
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  return (
    <figure className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="text-foreground w-full"
        role="img"
        aria-label="Weekly task completions"
      >
        {[0, 0.5, 1].map((f) => {
          const v = Math.round(max * f);
          return (
            <g key={f}>
              <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} style={{ stroke: "currentColor", strokeOpacity: 0.12 }} />
              <text x={m.l - 6} y={y(v) + 3} textAnchor="end" style={{ fill: "currentColor", fontSize: 10, opacity: 0.65 }}>
                {v}
              </text>
            </g>
          );
        })}
        {weekly.map((w, i) => {
          const x = m.l + i * (barW + gap);
          const top = y(w.completions);
          const h = H - m.b - top;
          return (
            <g key={w.weekStart}>
              <rect
                x={x}
                y={top}
                width={barW}
                height={Math.max(0.5, h)}
                fill="#0f766e"
                opacity={0.85}
              >
                {/* One string: the server drops a title made of several pieces. */}
                <title>{`${formatIsoDate(w.weekStart)}: ${w.completions} completed`}</title>
              </rect>
              {showWeek(i, weekly.length) ? (
                <text
                  x={x + barW / 2}
                  y={H - 8}
                  textAnchor={tickAnchor(i, weekly.length)}
                  style={{ fill: "currentColor", fontSize: 9, opacity: 0.65 }}
                >
                  {formatDayMonth(w.weekStart, false)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <figcaption className="text-muted-foreground mt-1 text-xs">
        Completions per week (Monday start). Zeros still count toward the sample.
      </figcaption>
    </figure>
  );
}

export function FinishHistogram({
  bins,
}: {
  bins: { weeks: number; label: string; count: number }[];
}) {
  if (!bins.length) {
    return <p className="text-muted-foreground text-sm">No simulation histogram.</p>;
  }
  const W = 640;
  const H = 180;
  const m = { l: 36, r: 12, t: 10, b: 28 };
  const max = niceMax(Math.max(...bins.map((b) => b.count), 1));
  const gap = 2;
  const inner = W - m.l - m.r;
  const barW = Math.max(2, (inner - gap * (bins.length - 1)) / bins.length);
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  return (
    <figure className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="text-foreground w-full"
        role="img"
        aria-label="Histogram of simulated weeks to finish"
      >
        {bins.map((b, i) => {
          const x = m.l + i * (barW + gap);
          const top = y(b.count);
          return (
            <g key={`${b.label}-${i}`}>
              <rect
                x={x}
                y={top}
                width={barW}
                height={Math.max(0.5, H - m.b - top)}
                fill="#1d4ed8"
                opacity={0.8}
              >
                <title>{`${b.label} weeks: ${b.count} sims`}</title>
              </rect>
              {i % Math.ceil(bins.length / 8) === 0 || i === bins.length - 1 ? (
                <text
                  x={x + barW / 2}
                  y={H - 8}
                  textAnchor="middle"
                  style={{ fill: "currentColor", fontSize: 9, opacity: 0.65 }}
                >
                  {b.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <figcaption className="text-muted-foreground mt-1 text-xs">
        Weeks until remaining backlog clears (each bar = count of simulations).
      </figcaption>
    </figure>
  );
}

export function BurnupChart({ points }: { points: BurnupPoint[] }) {
  if (!points.length) {
    return <p className="text-muted-foreground text-sm">No burnup points yet.</p>;
  }
  const W = 640;
  const H = 220;
  const m = { l: 40, r: 14, t: 12, b: 28 };
  const max = niceMax(
    Math.max(
      ...points.map((p) =>
        Math.max(p.scope, p.completed, p.p50 ?? 0, p.p85 ?? 0)
      ),
      1
    )
  );
  const n = points.length;
  const x = (i: number) =>
    m.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - m.l - m.r));
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const line = (vals: number[]) =>
    vals
      .map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
      .join("");
  const scope = line(points.map((p) => p.scope));
  const hist = points.filter((p) => p.p50 == null);
  const completed = line(hist.map((p) => p.completed));
  const forecastPts = points.filter((p) => p.p50 != null);
  const anchor = hist[hist.length - 1];
  const p50Path = (() => {
    if (!anchor || !forecastPts.length) return "";
    const idxs = [
      hist.length - 1,
      ...forecastPts.map((_, i) => hist.length + i),
    ];
    const vals = [anchor.completed, ...forecastPts.map((p) => p.p50!)];
    return vals
      .map((v, i) => `${i ? "L" : "M"}${x(idxs[i]!).toFixed(1)},${y(v).toFixed(1)}`)
      .join("");
  })();
  const p85Path = (() => {
    if (!anchor || !forecastPts.length) return "";
    const idxs = [
      hist.length - 1,
      ...forecastPts.map((_, i) => hist.length + i),
    ];
    const vals = [anchor.completed, ...forecastPts.map((p) => p.p85!)];
    return vals
      .map((v, i) => `${i ? "L" : "M"}${x(idxs[i]!).toFixed(1)},${y(v).toFixed(1)}`)
      .join("");
  })();

  const xticks = [0, Math.floor((n - 1) / 2), n - 1].filter(
    (v, i, a) => a.indexOf(v) === i && v >= 0 && v < n
  );

  return (
    <figure className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="text-foreground w-full"
        role="img"
        aria-label="Burnup: scope versus completed tasks"
      >
        {[0, 0.5, 1].map((f) => {
          const v = Math.round(max * f);
          return (
            <g key={f}>
              <line
                x1={m.l}
                x2={W - m.r}
                y1={y(v)}
                y2={y(v)}
                style={{ stroke: "currentColor", strokeOpacity: 0.12 }}
              />
              <text
                x={m.l - 6}
                y={y(v) + 3}
                textAnchor="end"
                style={{ fill: "currentColor", fontSize: 10, opacity: 0.65 }}
              >
                {v}
              </text>
            </g>
          );
        })}
        <path d={scope} fill="none" stroke="#52525b" strokeWidth={2} />
        <path d={completed} fill="none" stroke="#0f766e" strokeWidth={2.5} />
        {p50Path ? (
          <path
            d={p50Path}
            fill="none"
            stroke="#0f766e"
            strokeWidth={1.5}
            strokeDasharray="6 4"
            opacity={0.85}
          />
        ) : null}
        {p85Path ? (
          <path
            d={p85Path}
            fill="none"
            stroke="#b45309"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            opacity={0.9}
          />
        ) : null}
        {xticks.map((i) => (
          <text
            key={i}
            x={x(i)}
            y={H - 8}
            textAnchor={tickAnchor(xticks.indexOf(i), xticks.length)}
            style={{ fill: "currentColor", fontSize: 9, opacity: 0.65 }}
          >
            {formatIsoDate(points[i]!.date)}
          </text>
        ))}
      </svg>
      <figcaption className="text-muted-foreground mt-1 flex flex-wrap gap-3 text-xs">
        <span>
          <i className="mr-1 inline-block h-0.5 w-3 bg-zinc-600 align-middle" />
          Scope (task count)
        </span>
        <span>
          <i className="mr-1 inline-block h-0.5 w-3 bg-teal-700 align-middle" />
          Completed
        </span>
        {forecastPts.length ? (
          <>
            <span>
              <i className="mr-1 inline-block h-0.5 w-3 border-t border-dashed border-teal-700 align-middle" />
              P50 forecast
            </span>
            <span>
              <i className="mr-1 inline-block h-0.5 w-3 border-t border-dashed border-amber-700 align-middle" />
              P85 forecast
            </span>
          </>
        ) : null}
      </figcaption>
    </figure>
  );
}

export function CfdChart({ points }: { points: CfdPoint[] }) {
  if (!points.length) {
    return <p className="text-muted-foreground text-sm">No status history for a CFD yet.</p>;
  }
  const W = 640;
  const H = 220;
  const m = { l: 40, r: 14, t: 12, b: 28 };
  const totals = points.map((p) =>
    CFD_BOARD_STATUSES.reduce((s, k) => s + (p.counts[k] ?? 0), 0)
  );
  const max = niceMax(Math.max(...totals, 1));
  const n = points.length;
  const x = (i: number) =>
    m.l + (n <= 1 ? 0 : (i / (n - 1)) * (W - m.l - m.r));
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);

  // Build stacked areas bottom→top in board order
  const layers = CFD_BOARD_STATUSES.map((status) => {
    const tops: number[] = [];
    const bots: number[] = [];
    for (let i = 0; i < n; i++) {
      const below = CFD_BOARD_STATUSES.slice(
        0,
        CFD_BOARD_STATUSES.indexOf(status)
      ).reduce((s, k) => s + (points[i]!.counts[k] ?? 0), 0);
      const val = points[i]!.counts[status] ?? 0;
      bots.push(below);
      tops.push(below + val);
    }
    let d = tops
      .map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
      .join("");
    for (let i = n - 1; i >= 0; i--) {
      d += `L${x(i).toFixed(1)},${y(bots[i]!).toFixed(1)}`;
    }
    d += "Z";
    return { status, d };
  });

  const xticks = [0, Math.floor((n - 1) / 2), n - 1].filter(
    (v, i, a) => a.indexOf(v) === i && v >= 0 && v < n
  );

  return (
    <figure className="w-full">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="text-foreground w-full"
        role="img"
        aria-label="Cumulative flow diagram by board status"
      >
        {layers.map((layer) => (
          <path
            key={layer.status}
            d={layer.d}
            fill={CFD_STATUS_COLOR[layer.status]}
            opacity={0.75}
          />
        ))}
        {xticks.map((i) => (
          <text
            key={i}
            x={x(i)}
            y={H - 8}
            textAnchor={tickAnchor(xticks.indexOf(i), xticks.length)}
            style={{ fill: "currentColor", fontSize: 9, opacity: 0.65 }}
          >
            {formatIsoDate(points[i]!.date)}
          </text>
        ))}
      </svg>
      <figcaption className="text-muted-foreground mt-1 flex flex-wrap gap-3 text-xs">
        {CFD_BOARD_STATUSES.map((s) => (
          <span key={s}>
            <i
              className="mr-1 inline-block size-2.5 align-middle"
              style={{ background: CFD_STATUS_COLOR[s] }}
            />
            {CFD_STATUS_LABEL[s]}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
