import { useId } from "react";

import { formatIsoDate, formatMoney } from "@/modules/reports/format";
import { isoDay } from "@/lib/schedule/progress";
import type { LedgerLine } from "@/modules/budget/ledger";
import type { CostTrendPoint } from "@/modules/budget/ledger";
import type { ProjectReportData, StatusCount } from "@/modules/reports/types";

/**
 * Inline-SVG charts for the project report. Server-rendered (no JS), themed
 * through `--rpt-*` CSS variables, and print-safe: series differ by dash and
 * hatch pattern as well as colour, with dark outlines. Soft fills + CSS
 * motion for screen; print and prefers-reduced-motion keep the final frame.
 */

const monthName = (iso: string) => formatIsoDate(iso).split(" ")[1]!;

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

/** Keep edge tick labels inside the plot instead of clipping at the SVG edge. */
function tickAnchor(i: number, n: number) {
  return n > 1 && i === 0 ? "start" : n > 1 && i === n - 1 ? "end" : "middle";
}

/** Close an open polyline into a soft area down to the baseline. */
function areaFromLine(line: string, xFirst: number, xLast: number, yBase: number) {
  if (!line) return "";
  return `${line}L${xLast.toFixed(1)},${yBase.toFixed(1)}L${xFirst.toFixed(1)},${yBase.toFixed(1)}Z`;
}

type ChartPaintIds = {
  actual: string;
  planned: string;
  committed: string;
  barActual: string;
  hatch: string;
};

function ChartDefs({ ids }: { ids: ChartPaintIds }) {
  return (
    <defs>
      <linearGradient id={ids.actual} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" className="rpt-grad-actual-top" />
        <stop offset="100%" className="rpt-grad-actual-bot" />
      </linearGradient>
      <linearGradient id={ids.planned} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" className="rpt-grad-planned-top" />
        <stop offset="100%" className="rpt-grad-planned-bot" />
      </linearGradient>
      <linearGradient id={ids.committed} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" className="rpt-grad-committed-top" />
        <stop offset="100%" className="rpt-grad-committed-bot" />
      </linearGradient>
      <linearGradient id={ids.barActual} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" className="rpt-grad-bar-actual-start" />
        <stop offset="100%" className="rpt-grad-bar-actual-end" />
      </linearGradient>
      <pattern id={ids.hatch} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="5" height="5" className="rpt-hatch-bg" />
        <line x1="0" y1="0" x2="0" y2="5" className="rpt-hatch-line" />
      </pattern>
    </defs>
  );
}

function useChartPaintIds(): ChartPaintIds {
  const uid = useId().replace(/:/g, "");
  return {
    actual: `rpt-ga-${uid}`,
    planned: `rpt-gp-${uid}`,
    committed: `rpt-gc-${uid}`,
    barActual: `rpt-gba-${uid}`,
    hatch: `rpt-hatch-${uid}`,
  };
}

export function SCurveChart({
  curve,
  history,
  asOf,
}: {
  curve: ProjectReportData["schedule"]["curve"];
  history: ProjectReportData["schedule"]["history"];
  asOf: string;
}) {
  const ids = useChartPaintIds();
  if (!curve.length) return <p className="rpt-empty">No dated tasks, so there is no S-curve yet.</p>;
  const W = 640;
  const H = 248;
  const m = { l: 42, r: 18, t: 16, b: 32 };
  const d0 = isoDay(curve[0]!.date);
  const d1 = Math.max(isoDay(curve[curve.length - 1]!.date), d0 + 1);
  const x = (iso: string) => m.l + ((isoDay(iso) - d0) / (d1 - d0)) * (W - m.l - m.r);
  const y = (pct: number) => m.t + (1 - pct / 100) * (H - m.t - m.b);
  const yBase = y(0);
  const planned = curve.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.planned).toFixed(1)}`).join("");
  const act = curve.filter((p) => p.actual != null);
  const actual = act.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.actual!).toFixed(1)}`).join("");
  const plannedArea = areaFromLine(planned, x(curve[0]!.date), x(curve[curve.length - 1]!.date), yBase);
  const actualArea =
    act.length > 1
      ? areaFromLine(actual, x(act[0]!.date), x(act[act.length - 1]!.date), yBase)
      : "";
  const xt = ticks(d0, d1, 6);
  const asOfX = isoDay(asOf) >= d0 && isoDay(asOf) <= d1 ? x(asOf) : null;
  return (
    <figure className="rpt-chart rpt-chart--animate">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="S-curve: planned versus actual percent complete">
        <ChartDefs ids={ids} />
        {[0, 25, 50, 75, 100].map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} className="rpt-grid" />
            <text x={m.l - 8} y={y(v) + 3} textAnchor="end" className="rpt-axis">
              {v}%
            </text>
          </g>
        ))}
        {xt.map((d, i, all) => {
          const iso = new Date(d * 86_400_000).toISOString().slice(0, 10);
          return (
            <text key={d} x={x(iso)} y={H - 10} textAnchor={tickAnchor(i, all.length)} className="rpt-axis">
              {formatIsoDate(iso)}
            </text>
          );
        })}
        {plannedArea ? <path d={plannedArea} className="rpt-area rpt-area--planned" fill={`url(#${ids.planned})`} /> : null}
        {actualArea ? <path d={actualArea} className="rpt-area rpt-area--actual" fill={`url(#${ids.actual})`} /> : null}
        {asOfX != null ? (
          <g>
            <line x1={asOfX} x2={asOfX} y1={m.t} y2={H - m.b} className="rpt-asof" />
            <text
              x={asOfX > W - m.r - 40 ? asOfX - 4 : asOfX + 4}
              y={m.t + 10}
              textAnchor={asOfX > W - m.r - 40 ? "end" : "start"}
              className="rpt-axis rpt-axis--strong"
            >
              As of
            </text>
          </g>
        ) : null}
        <path d={planned} className="rpt-line rpt-line--planned" />
        {actual ? <path d={actual} className="rpt-line rpt-line--actual" /> : null}
        {act.length ? (
          <circle cx={x(act[act.length - 1]!.date)} cy={y(act[act.length - 1]!.actual!)} r={4.5} className="rpt-dot rpt-dot--actual" />
        ) : null}
        {history
          .filter((h) => isoDay(h.date) >= d0 && isoDay(h.date) <= d1)
          .map((h) => (
            <rect key={h.date} x={x(h.date) - 3} y={y(h.pct) - 3} width={6} height={6} rx={1} className="rpt-dot rpt-dot--history" />
          ))}
      </svg>
      <figcaption className="rpt-legend">
        <span><i className="rpt-key rpt-key--planned" /> Planned (baseline, duration-weighted)</span>
        <span><i className="rpt-key rpt-key--actual" /> Actual (reported progress, spread from task start; today = % complete)</span>
        {history.length ? <span><i className="rpt-key rpt-key--history" /> Earlier reports</span> : null}
      </figcaption>
    </figure>
  );
}

export function CostByCodeChart({ lines }: { lines: LedgerLine[] }) {
  const ids = useChartPaintIds();
  if (!lines.length) return <p className="rpt-empty">No budget lines or coded costs.</p>;
  const W = 640;
  const row = 40;
  const m = { l: 158, r: 74, t: 10, b: 28 };
  const H = m.t + m.b + row * lines.length;
  const max = niceMax(Math.max(...lines.flatMap((l) => [l.revised, l.committed, l.actual])));
  const x = (v: number) => m.l + (v / max) * (W - m.l - m.r);
  const bars: { key: "revised" | "committed" | "actual"; cls: string; fill?: string }[] = [
    { key: "revised", cls: "rpt-bar--revised" },
    { key: "committed", cls: "rpt-bar--committed", fill: `url(#${ids.hatch})` },
    { key: "actual", cls: "rpt-bar--actual", fill: `url(#${ids.barActual})` },
  ];
  return (
    <figure className="rpt-chart rpt-chart--animate">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Budget, committed and actual by cost code">
        <ChartDefs ids={ids} />
        {ticks(0, max, 5).map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={m.t} y2={H - m.b} className="rpt-grid" />
            <text x={x(v)} y={H - 8} textAnchor="middle" className="rpt-axis">
              {compact(v)}
            </text>
          </g>
        ))}
        {lines.map((l, i) => {
          const top = m.t + i * row + 6;
          return (
            <g key={l.id} className="rpt-bar-group" style={{ ["--rpt-i" as string]: i }}>
              <text x={m.l - 10} y={top + 12} textAnchor="end" className="rpt-axis rpt-axis--strong">
                {l.code}
              </text>
              <text x={m.l - 10} y={top + 24} textAnchor="end" className="rpt-axis">
                {l.name.length > 20 ? `${l.name.slice(0, 19)}…` : l.name}
                {l.unbudgeted ? " *" : ""}
              </text>
              {bars.map((b, j) => (
                <rect
                  key={b.key}
                  x={m.l}
                  y={top + j * 10}
                  width={Math.max(0.5, x(l[b.key]) - m.l)}
                  height={8}
                  rx={1}
                  className={`rpt-bar ${b.cls}`}
                  fill={b.fill}
                />
              ))}
              <text x={x(Math.max(l.revised, l.committed, l.actual)) + 6} y={top + 18} className="rpt-axis">
                {compact(l.actual)}
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="rpt-legend">
        <span><i className="rpt-key rpt-key--revised" /> Revised budget</span>
        <span><i className="rpt-key rpt-key--committedbar" /> Committed (POs)</span>
        <span><i className="rpt-key rpt-key--actualbar" /> Actual (cost entries)</span>
        {lines.some((l) => l.unbudgeted) ? <span>* no budget line</span> : null}
      </figcaption>
    </figure>
  );
}

export function CostTrendChart({
  trend,
  pvCurve,
  ev,
  bac,
  asOf,
}: {
  trend: CostTrendPoint[];
  pvCurve: { date: string; pv: number }[];
  ev: number;
  bac: number;
  asOf: string;
}) {
  const ids = useChartPaintIds();
  const dates = [...trend.map((t) => t.date), ...pvCurve.map((p) => p.date), asOf].sort();
  if (!trend.length && !pvCurve.length)
    return <p className="rpt-empty">No cost entries, commitments or planned value yet.</p>;
  const W = 640;
  const H = 248;
  const m = { l: 68, r: 18, t: 16, b: 32 };
  const d0 = isoDay(dates[0]!);
  const d1 = Math.max(isoDay(dates[dates.length - 1]!), d0 + 1);
  const max = niceMax(
    Math.max(bac, ev, ...trend.map((t) => Math.max(t.actual, t.committed)), ...pvCurve.map((p) => p.pv))
  );
  const x = (iso: string) => m.l + ((isoDay(iso) - d0) / (d1 - d0)) * (W - m.l - m.r);
  const y = (v: number) => m.t + (1 - v / max) * (H - m.t - m.b);
  const yBase = y(0);
  const step = (pts: { date: string; v: number }[]) => {
    if (!pts.length) return "";
    let d = `M${x(pts[0]!.date).toFixed(1)},${y(0).toFixed(1)}`;
    let prev = 0;
    for (const p of pts) {
      d += `L${x(p.date).toFixed(1)},${y(prev).toFixed(1)}L${x(p.date).toFixed(1)},${y(p.v).toFixed(1)}`;
      prev = p.v;
    }
    return d + `L${x(asOf > pts[pts.length - 1]!.date ? asOf : pts[pts.length - 1]!.date).toFixed(1)},${y(prev).toFixed(1)}`;
  };
  const stepArea = (pts: { date: string; v: number }[]) => {
    const line = step(pts);
    if (!line || !pts.length) return "";
    const x0 = x(pts[0]!.date);
    const x1 = x(asOf > pts[pts.length - 1]!.date ? asOf : pts[pts.length - 1]!.date);
    return `${line}L${x1.toFixed(1)},${yBase.toFixed(1)}L${x0.toFixed(1)},${yBase.toFixed(1)}Z`;
  };
  const pv = pvCurve.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.pv).toFixed(1)}`).join("");
  const pvArea =
    pvCurve.length > 1
      ? areaFromLine(pv, x(pvCurve[0]!.date), x(pvCurve[pvCurve.length - 1]!.date), yBase)
      : "";
  const actualLine = step(trend.map((t) => ({ date: t.date, v: t.actual })));
  const committedLine = step(trend.map((t) => ({ date: t.date, v: t.committed })));
  const ax = x(asOf);
  return (
    <figure className="rpt-chart rpt-chart--animate">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Cost trend: planned value, actual and committed">
        <ChartDefs ids={ids} />
        {ticks(0, max, 5).map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} className="rpt-grid" />
            <text x={m.l - 8} y={y(v) + 3} textAnchor="end" className="rpt-axis">
              {compact(v)}
            </text>
          </g>
        ))}
        {ticks(d0, d1, 6).map((d, i, all) => {
          const iso = new Date(d * 86_400_000).toISOString().slice(0, 10);
          return (
            <text key={d} x={x(iso)} y={H - 10} textAnchor={tickAnchor(i, all.length)} className="rpt-axis">
              {formatIsoDate(iso)}
            </text>
          );
        })}
        {pvArea ? <path d={pvArea} className="rpt-area rpt-area--planned" fill={`url(#${ids.planned})`} /> : null}
        {trend.length ? (
          <path
            d={stepArea(trend.map((t) => ({ date: t.date, v: t.committed })))}
            className="rpt-area rpt-area--committed"
            fill={`url(#${ids.committed})`}
          />
        ) : null}
        {trend.length ? (
          <path
            d={stepArea(trend.map((t) => ({ date: t.date, v: t.actual })))}
            className="rpt-area rpt-area--actual"
            fill={`url(#${ids.actual})`}
          />
        ) : null}
        {bac > 0 ? (
          <g>
            <line x1={m.l} x2={W - m.r} y1={y(bac)} y2={y(bac)} className="rpt-line rpt-line--bac" />
            <text x={W - m.r - 2} y={y(bac) - 5} textAnchor="end" className="rpt-axis rpt-axis--strong">
              BAC {compact(bac)}
            </text>
          </g>
        ) : null}
        <line x1={ax} x2={ax} y1={m.t} y2={H - m.b} className="rpt-asof" />
        {pv ? <path d={pv} className="rpt-line rpt-line--planned" /> : null}
        {committedLine ? <path d={committedLine} className="rpt-line rpt-line--committed" /> : null}
        {actualLine ? <path d={actualLine} className="rpt-line rpt-line--actual" /> : null}
        <path d={`M${ax},${y(ev) - 6}l6,6l-6,6l-6,-6z`} className="rpt-dot rpt-dot--ev" />
      </svg>
      <figcaption className="rpt-legend">
        <span><i className="rpt-key rpt-key--planned" /> Planned value (BAC × planned %)</span>
        <span><i className="rpt-key rpt-key--actual" /> Actual cost (cumulative)</span>
        <span><i className="rpt-key rpt-key--committed" /> Committed (cumulative)</span>
        <span><i className="rpt-key rpt-key--ev" /> Earned value today</span>
      </figcaption>
    </figure>
  );
}

const DONUT_TONES = ["rpt-seg-1", "rpt-seg-2", "rpt-seg-3", "rpt-seg-4", "rpt-seg-5", "rpt-seg-6", "rpt-seg-7"];

export function Donut({ title, items }: { title: string; items: StatusCount[] }) {
  const total = items.reduce((s, i) => s + i.count, 0);
  const R = 40;
  const C = 2 * Math.PI * R;
  let offset = 0;
  return (
    <figure className="rpt-donut rpt-chart--animate">
      <svg viewBox="0 0 120 120" role="img" aria-label={`${title}: ${total} total`}>
        <circle cx="60" cy="60" r={R} className="rpt-donut-track" />
        {total > 0
          ? items.map((it, i) => {
              if (!it.count) return null;
              const len = (it.count / total) * C;
              const el = (
                <circle
                  key={it.status}
                  cx="60"
                  cy="60"
                  r={R}
                  className={`rpt-donut-seg ${DONUT_TONES[i % DONUT_TONES.length]}`}
                  strokeDasharray={`${len} ${C - len}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 60 60)"
                  style={{ ["--rpt-seg-len" as string]: len, ["--rpt-seg-gap" as string]: C - len, ["--rpt-i" as string]: i }}
                />
              );
              offset += len;
              return el;
            })
          : null}
        <text x="60" y="58" textAnchor="middle" className="rpt-donut-total">
          {total}
        </text>
        <text x="60" y="74" textAnchor="middle" className="rpt-axis">
          total
        </text>
      </svg>
      <figcaption>
        <strong className="rpt-donut-title">{title}</strong>
        <ul className="rpt-donut-legend">
          {items.map((it, i) => (
            <li key={it.status} className={it.count ? "" : "rpt-muted"}>
              <i className={`rpt-key rpt-key--seg ${DONUT_TONES[i % DONUT_TONES.length]}`} />
              {it.label} <b>{it.count}</b>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}

export function MiniGantt({ gantt, asOf }: { gantt: ProjectReportData["schedule"]["gantt"]; asOf: string }) {
  if (!gantt.rows.length || !gantt.from || !gantt.to)
    return <p className="rpt-empty">No dated tasks to chart.</p>;
  const W = 640;
  const rowH = 19;
  const m = { l: 196, r: 12, t: 22, b: 8 };
  const H = m.t + m.b + rowH * gantt.rows.length;
  const starts = gantt.rows.flatMap((r) => [r.start, r.baseStart]).filter(Boolean) as string[];
  const ends = gantt.rows.flatMap((r) => [r.end, r.baseEnd]).filter(Boolean) as string[];
  const d0 = Math.min(...starts.map(isoDay), isoDay(gantt.from));
  const d1 = Math.max(...ends.map(isoDay), isoDay(gantt.to), d0 + 1) + 1;
  const x = (day: number) => m.l + ((day - d0) / (d1 - d0)) * (W - m.l - m.r);
  const months: number[] = [];
  const first = new Date(d0 * 86_400_000);
  for (let dt = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1)); dt.getTime() / 86_400_000 < d1; dt.setUTCMonth(dt.getUTCMonth() + 1)) {
    months.push(Math.floor(dt.getTime() / 86_400_000));
  }
  const asOfDay = isoDay(asOf);
  const every = Math.max(1, Math.ceil(months.length / 14));
  return (
    <figure className="rpt-chart rpt-chart--animate">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Schedule snapshot (Gantt)">
        <text x={m.l} y={13} className="rpt-axis">
          {formatIsoDate(gantt.from)}
        </text>
        {months.map((d, i) => {
          const iso = new Date(d * 86_400_000).toISOString().slice(0, 10);
          return (
            <g key={d}>
              <line x1={x(d)} x2={x(d)} y1={m.t - 4} y2={H - m.b} className="rpt-grid" />
              {i % every === 0 && x(d) - m.l > 62 ? (
                <text x={x(d) + 3} y={13} className="rpt-axis">
                  {iso.slice(5, 7) === "01" ? iso.slice(0, 4) : monthName(iso)}
                </text>
              ) : null}
            </g>
          );
        })}
        {gantt.rows.map((r, i) => {
          const top = m.t + i * rowH;
          const label = `${"  ".repeat(Math.min(r.depth, 3))}${r.wbs ? `${r.wbs} ` : ""}${r.title}`;
          const s = r.start ? isoDay(r.start) : null;
          const e = r.end ? isoDay(r.end) + 1 : null;
          const bs = r.baseStart ? isoDay(r.baseStart) : null;
          const be = r.baseEnd ? isoDay(r.baseEnd) + 1 : null;
          return (
            <g key={r.id} className="rpt-gantt-row" style={{ ["--rpt-i" as string]: i }}>
              {i % 2 ? <rect x={0} y={top} width={W} height={rowH} className="rpt-row-alt" /> : null}
              <text x={8} y={top + 13} className={`rpt-axis ${r.summary ? "rpt-axis--strong" : ""}`} xmlSpace="preserve">
                {label.length > 30 ? `${label.slice(0, 29)}…` : label}
              </text>
              {bs != null && be != null ? (
                <rect x={x(bs)} y={top + 13} width={Math.max(1, x(be) - x(bs))} height={3} rx={0.5} className="rpt-gantt-base" />
              ) : null}
              {s != null && e != null ? (
                r.summary ? (
                  <rect x={x(s)} y={top + 5} width={Math.max(1, x(e) - x(s))} height={5} rx={0.5} className="rpt-gantt-summary" />
                ) : r.milestone ? (
                  <path d={`M${x(s)},${top + 3}l5,6l-5,6l-5,-6z`} className={`rpt-gantt-ms ${r.critical ? "rpt-gantt--critical" : ""}`} />
                ) : (
                  <g>
                    <rect
                      x={x(s)}
                      y={top + 4}
                      width={Math.max(2, x(e) - x(s))}
                      height={10}
                      rx={1}
                      className={`rpt-gantt-bar rpt-gantt--${r.status} ${r.critical ? "rpt-gantt--critical" : ""} ${r.atRisk ? "rpt-gantt--at-risk" : ""}`}
                    />
                    <rect x={x(s)} y={top + 4} width={Math.max(0, ((x(e) - x(s)) * r.progress) / 100)} height={10} rx={1} className="rpt-gantt-progress" />
                  </g>
                )
              ) : null}
            </g>
          );
        })}
        {asOfDay >= d0 && asOfDay <= d1 ? (
          <line x1={x(asOfDay)} x2={x(asOfDay)} y1={m.t - 4} y2={H - m.b} className="rpt-asof" />
        ) : null}
      </svg>
      <figcaption className="rpt-legend">
        <span><i className="rpt-key rpt-key--bar" /> Planned bar (dark = progress)</span>
        <span><i className="rpt-key rpt-key--critical" /> Critical path</span>
        <span><i className="rpt-key rpt-key--at-risk" /> At risk</span>
        <span><i className="rpt-key rpt-key--base" /> Baseline</span>
        <span><i className="rpt-key rpt-key--asof" /> As of</span>
        {gantt.hiddenCount ? <span>+{gantt.hiddenCount} more task(s) on the Schedule page</span> : null}
      </figcaption>
    </figure>
  );
}
