import type { ReactNode } from "react";

import { HealthBadge } from "@/components/health-badge";
import { kpiHealthToKey } from "@/components/progress-fill";
import { formatDateRange } from "@/lib/format";
import { isoDay } from "@/lib/schedule/progress";
import { sideLabel } from "@/modules/contracts/vocabulary";
import {
  clip,
  contractLines,
  contractTitle,
  countOf,
  decisions,
  diaryNote,
  finishDates,
  hasMoney,
  headline,
  lateWork,
  MAX_CONTRACT_LINES,
  MAX_DECISIONS,
  MAX_RISKS,
  milestoneRows,
  moneyTitle,
  riskLines,
  scheduleRows,
  siteItems,
  timeTitle,
  trustNote,
} from "@/modules/reports/brief";
import { formatDate, formatIsoDate, formatMoney, headlineMoney, monthLabel, shownStart, wholeMoney } from "@/modules/reports/format";
import type { ProjectReportData } from "@/modules/reports/types";

/** The report itself: four pages. The full lists are the appendix. */

// Sized so an ordinary project fits one A4 page each; the appendix has the rest.
const LATE_ROWS = 5;
const NEXT_ROWS = 4;
const MILESTONE_ROWS = 3;
const COST_ROWS = 8;
const COST_ROWS_WITH_CONTRACT = 5;
const SITE_ROWS = 4;

function Page({
  id,
  title,
  sub,
  brief,
  children,
}: {
  id: string;
  title?: string;
  sub?: string;
  /** Next to nothing to say: carry on under the page before it. */
  brief?: boolean;
  children?: ReactNode;
}) {
  return (
    <section className={`rpt-page${brief ? " rpt-page--brief" : ""}`} data-report-page={id} aria-label={title}>
      {title ? <PageHeading title={title} sub={sub} /> : null}
      {children}
    </section>
  );
}

function PageHeading({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="rpt-lead">
      <h2>{title}</h2>
      {sub ? <p>{sub}</p> : null}
    </div>
  );
}

function Part({ title, children, note }: { title: string; children: ReactNode; note?: boolean }) {
  return (
    <section className={`rpt-part${note ? " rpt-part--note" : ""}`}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function List({ head, right = [], children }: { head: string[]; right?: number[]; children: ReactNode }) {
  return (
    <div className="rpt-list-wrap">
      <table className="rpt-list">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} className={right.includes(i) ? "rpt-r" : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function More({ n, what }: { n: number; what: string }) {
  return n > 0 ? (
    <p className="rpt-more">
      {n.toLocaleString("en-US")} more {what} in the appendix.
    </p>
  ) : null;
}

function Figure({ label, value, sub, bad }: { label: string; value: string; sub: string; bad?: boolean }) {
  return (
    <div className="rpt-figure">
      <div className="rpt-figure-label">{label}</div>
      <div className={`rpt-figure-value${bad ? " rpt-neg" : ""}`}>{value}</div>
      <div className="rpt-figure-sub">{sub}</div>
    </div>
  );
}

function days(n: number) {
  return `${n.toLocaleString("en-US")} ${n === 1 ? "day" : "days"}`;
}

/** Work done against plan, both lines named on the chart. */
function ProgressCurve({ d, short }: { d: ProjectReportData; short: boolean }) {
  const curve = d.schedule.curve;
  if (curve.length < 2) return <p className="rpt-empty">No dated tasks to chart yet.</p>;
  const W = 682;
  const H = short ? 178 : 226;
  const m = { l: 42, r: 20, t: 12, b: 26 };
  const d0 = isoDay(curve[0]!.date);
  const d1 = Math.max(isoDay(curve[curve.length - 1]!.date), d0 + 1);
  const at = Math.min(Math.max(isoDay(d.asOf), d0), d1);
  const x = (day: number) => m.l + ((day - d0) / (d1 - d0)) * (W - m.l - m.r);
  const y = (pct: number) => m.t + (1 - Math.min(100, Math.max(0, pct)) / 100) * (H - m.t - m.b);
  const line = (pts: { day: number; pct: number }[]) =>
    pts.map((p) => `${x(p.day).toFixed(1)},${y(p.pct).toFixed(1)}`).join(" ");
  const actual = curve.filter((p) => p.actual != null).map((p) => ({ day: isoDay(p.date), pct: p.actual! }));
  const planned = Math.round(d.summary.plannedPct);
  const done = d.summary.pctComplete;
  const px = x(at);
  const left = px > W / 2;
  // The higher line's name goes above its point, the lower one's below.
  const upper = planned >= done;
  const label = (pct: number, above: boolean) =>
    above ? (y(pct) < m.t + 24 ? y(pct) + 26 : y(pct) - 11) : y(pct) > H - m.b - 22 ? y(pct) - 11 : y(pct) + 21;
  const plannedY = label(planned, upper);
  let doneY = label(done, !upper);
  if (Math.abs(plannedY - doneY) < 17) doneY = plannedY + (upper ? 17 : -17);
  const tx = left ? px - 12 : px + 12;
  const anchor = left ? "end" : "start";
  return (
    <figure className="rpt-figure-chart rpt-figure-chart--fit">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Work done against plan: ${planned}% planned, ${done}% done on ${formatIsoDate(d.asOf)}`}
      >
        {[0, 50, 100].map((v) => (
          <g key={v}>
            <line x1={m.l} x2={W - m.r} y1={y(v)} y2={y(v)} className="rpt-rule" />
            <text x={m.l - 8} y={y(v) + 4} textAnchor="end" className="rpt-tick">
              {v}%
            </text>
          </g>
        ))}
        <line x1={px} x2={px} y1={m.t} y2={H - m.b} className="rpt-today" />
        <polyline points={line(curve.map((p) => ({ day: isoDay(p.date), pct: p.planned })))} className="rpt-curve rpt-curve--planned" />
        <polyline points={line(actual)} className="rpt-curve rpt-curve--done" />
        <circle cx={px} cy={y(planned)} r={4.5} className="rpt-end rpt-end--planned" />
        <circle cx={px} cy={y(done)} r={5} className="rpt-end rpt-end--done" />
        <text x={tx} y={plannedY} textAnchor={anchor} className="rpt-name">
          Planned {planned}%
        </text>
        <text x={tx} y={doneY} textAnchor={anchor} className="rpt-name">
          Done {done}%
        </text>
        {px - m.l > 130 ? (
          <text x={m.l} y={H - 6} className="rpt-tick">
            {monthLabel(curve[0]!.date)}
          </text>
        ) : null}
        <text x={px} y={H - 6} textAnchor={px > W - 70 ? "end" : px < m.l + 40 ? "start" : "middle"} className="rpt-tick">
          {formatIsoDate(d.asOf)}
        </text>
        {W - m.r - px > 100 ? (
          <text x={W - m.r} y={H - 6} textAnchor="end" className="rpt-tick">
            {monthLabel(curve[curve.length - 1]!.date)}
          </text>
        ) : null}
      </svg>
    </figure>
  );
}

/** Each row's planned bar, how much is done, and how late it is today. */
function TimeChart({ d }: { d: ProjectReportData }) {
  const { rows, more } = scheduleRows(d);
  if (!rows.length) return null;
  const f = finishDates(d);
  const W = 682;
  const rowH = rows.length > 8 ? 22 : 27;
  const m = { l: 172, r: 14, t: 24, b: 24 };
  const H = m.t + rows.length * rowH + m.b;
  const now = isoDay(d.asOf);
  const target = f.target ? isoDay(f.target) : null;
  const all = [...rows.flatMap((r) => [isoDay(r.start!), isoDay(r.end!) + 1]), now, ...(target == null ? [] : [target])];
  const d0 = Math.min(...all);
  const d1 = Math.max(...all, d0 + 7);
  const x = (day: number) => m.l + ((day - d0) / (d1 - d0)) * (W - m.l - m.r);
  const months: string[] = [];
  const from = new Date(d0 * 86_400_000);
  for (
    let dt = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1));
    dt.getTime() / 86_400_000 < d1;
    dt.setUTCMonth(dt.getUTCMonth() + 1)
  )
    months.push(dt.toISOString().slice(0, 10));
  const every = Math.max(1, Math.ceil(months.length / 7));
  const bottom = m.t + rows.length * rowH;
  const nowX = x(now);
  const targetX = target == null ? null : x(target);
  const targetText = f.target ? `${d.contract?.currentCompletion ? "Contract completion" : "Project end"}, ${formatIsoDate(f.target)}` : "";
  // The two dates sit on one line under the chart: drop today's when they'd touch.
  const crowded = targetX != null && Math.abs(targetX - nowX) < 150;
  const edge = (px: number, half: number) => (px + half > W ? "end" : px - half < 0 ? "start" : "middle");
  return (
    <figure className="rpt-figure-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Schedule on ${formatIsoDate(d.asOf)}: ${rows.map((r) => `${r.title} ${r.progress}% done${r.daysLate ? `, ${days(r.daysLate)} late` : ""}`).join("; ")}`}
      >
        {months.map((iso, i) =>
          i % every ? null : (
            <g key={iso}>
              <line x1={x(isoDay(iso))} x2={x(isoDay(iso))} y1={m.t - 6} y2={bottom} className="rpt-rule" />
              {x(isoDay(iso)) < W - 44 ? (
                <text x={x(isoDay(iso)) + 4} y={12} className="rpt-tick">
                  {monthLabel(iso)}
                </text>
              ) : null}
            </g>
          )
        )}
        {rows.map((r, i) => {
          const mid = m.t + i * rowH + rowH / 2;
          const a = x(isoDay(r.start!));
          const b = Math.max(a + 3, x(isoDay(r.end!) + 1));
          const text = `${days(r.daysLate)} late`;
          const roomy = nowX - b > 100;
          return (
            <g key={r.id}>
              <text x={0} y={mid + 4} className="rpt-row-name">
                {clip(r.title, 25)}
              </text>
              {r.milestone ? (
                <path d={`M${a},${mid - 7}l7,7l-7,7l-7,-7z`} className="rpt-ms" />
              ) : (
                <>
                  <rect x={a} y={mid - 7} width={b - a} height={14} rx={3} className="rpt-plan" />
                  {r.progress > 0 ? (
                    <rect x={a} y={mid - 7} width={((b - a) * Math.min(100, r.progress)) / 100} height={14} rx={3} className="rpt-done" />
                  ) : null}
                </>
              )}
              {r.daysLate > 0 && nowX > b ? (
                <>
                  <line x1={b + 3} x2={nowX} y1={mid} y2={mid} className="rpt-late-line" />
                  {roomy ? (
                    <>
                      <rect x={(b + nowX) / 2 - 46} y={mid - 9} width={92} height={18} className="rpt-paper" />
                      <text x={(b + nowX) / 2} y={mid + 4} textAnchor="middle" className="rpt-late-text">
                        {text}
                      </text>
                    </>
                  ) : null}
                </>
              ) : null}
            </g>
          );
        })}
        {targetX != null ? (
          <g>
            <line x1={targetX} x2={targetX} y1={m.t - 6} y2={bottom + 4} className="rpt-target" />
            <text x={targetX} y={H - 5} textAnchor={edge(targetX, 100)} className="rpt-mark">
              {targetText}
            </text>
          </g>
        ) : null}
        <line x1={nowX} x2={nowX} y1={m.t - 6} y2={bottom + 4} className="rpt-today" />
        {crowded ? null : (
          <text x={nowX} y={H - 5} textAnchor={edge(nowX, 40)} className="rpt-mark">
            {formatIsoDate(d.asOf)}
          </text>
        )}
      </svg>
      <figcaption className="rpt-chart-key">
        <span><i className="rpt-swatch rpt-swatch--done" /> Done</span>
        <span><i className="rpt-swatch rpt-swatch--plan" /> Planned</span>
        <span><i className="rpt-swatch rpt-swatch--today" /> Report date</span>
        {more ? <span>{more.toLocaleString("en-US")} more rows in the appendix</span> : null}
      </figcaption>
    </figure>
  );
}

type CostRow = { key: string; name: string; revised: number; committed: number; actual: number; forecast: number };

function costRows(d: ProjectReportData): CostRow[] {
  const lines = [...d.cost.lines].sort((a, b) => b.revised - a.revised || b.actual - a.actual);
  const row = (l: (typeof lines)[number]): CostRow => ({
    key: l.id,
    name: `${l.code} ${l.name}`,
    revised: l.revised,
    committed: l.committed,
    actual: l.actual,
    forecast: l.forecast,
  });
  const room = d.contract ? COST_ROWS_WITH_CONTRACT : COST_ROWS;
  if (lines.length <= room) return lines.map(row);
  const rest = lines.slice(room - 1);
  const sum = (k: "revised" | "committed" | "actual" | "forecast") => rest.reduce((a, l) => a + l[k], 0);
  return [
    ...lines.slice(0, room - 1).map(row),
    { key: "rest", name: `${rest.length} other codes`, revised: sum("revised"), committed: sum("committed"), actual: sum("actual"), forecast: sum("forecast") },
  ];
}

function CostBars({ rows }: { rows: CostRow[] }) {
  const W = 682;
  const rowH = rows.length > 4 ? 28 : 32;
  const m = { l: 190, r: 78, t: 4 };
  const H = m.t + rows.length * rowH;
  const max = Math.max(1, ...rows.flatMap((r) => [r.revised, r.committed, r.actual]));
  const w = (v: number) => (Math.max(0, v) / max) * (W - m.l - m.r);
  return (
    <figure className="rpt-figure-chart">
      <figcaption className="rpt-chart-key">
        <span><i className="rpt-swatch rpt-swatch--spent" /> Spent</span>
        <span><i className="rpt-swatch rpt-swatch--ordered" /> Ordered</span>
        <span><i className="rpt-swatch rpt-swatch--budget" /> Budget</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Budget, ordered and spent by cost code. The table below has the figures.">
        {rows.map((r, i) => {
          const y = m.t + i * rowH;
          return (
            <g key={r.key}>
              <text x={0} y={y + 15.5} className="rpt-row-name">
                {clip(r.name, 28)}
              </text>
              <rect x={m.l} y={y} width={w(r.revised)} height={22} rx={4} className="rpt-budget" />
              <rect x={m.l} y={y} width={w(r.committed)} height={22} rx={4} className="rpt-ordered" />
              <rect x={m.l} y={y + 5} width={w(r.actual)} height={12} rx={3} className="rpt-spent" />
              <text x={m.l + w(Math.max(r.revised, r.committed, r.actual)) + 8} y={y + 15.5} className="rpt-tick">
                {(max >= 1e8 ? formatMoney(r.revised, "TTD", { compact: true }) : wholeMoney(r.revised)).replace("TT$", "")}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

const whole = (n: number) => Math.round(n).toLocaleString("en-US");

/** From this budget up, the cost table counts in thousands so its columns fit. */
const THOUSANDS_FROM = 100_000_000;

function Difference({ budget, forecast, unit }: { budget: number; forecast: number; unit: number }) {
  const by = Math.round((forecast - budget) / unit);
  if (!by) return <>On budget</>;
  return <span className={by > 0 ? "rpt-neg" : undefined}>{whole(Math.abs(by))} {by > 0 ? "over" : "under"}</span>;
}

function Notes({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).map((p, i) => (
        <p key={i} className="rpt-para">{p}</p>
      ))}
    </>
  );
}

export function ReportPages({
  data: d,
  assessment,
  notes,
  runId,
  showAppendix,
}: {
  data: ProjectReportData;
  /** The project team's own words; empty while the text is still the generated one. */
  assessment: string;
  notes: string;
  runId: string;
  /** The appendix follows in the same document. */
  showAppendix: boolean;
}) {
  const s = d.summary;
  const f = finishDates(d);
  const money = hasMoney(d);
  const over = d.cost.totals.forecast - d.cost.totals.revised;
  const asks = decisions(d);
  const late = lateWork(d);
  const contractLate = d.schedule.overdue.filter((t) => t.contractTask).length;
  const time = timeTitle(d);
  const next = d.schedule.lookahead;
  const { rows: milestones, missed } = milestoneRows(d);
  const finished = d.schedule.completedInPeriod ?? [];
  const cost = costRows(d);
  const moneyHead = moneyTitle(d);
  const unit = Math.max(d.cost.totals.revised, d.cost.totals.forecast) >= THOUSANDS_FROM ? 1000 : 1;
  const amount = (n: number) => whole(n / unit);
  const c = d.contract;
  const terms = contractLines(d);
  const risks = riskLines(d);
  const site = siteItems(d);
  const photo = d.field.photos.find((p) => p.url);
  const waits = late.some((t) => t.waitingOn);

  return (
    <div className="rpt-pages">
      <Page id="1">
        <header className="rpt-masthead">
          <div>
            <h1>{d.project.name}</h1>
            <p>
              {[d.project.code, d.project.client].filter(Boolean).join(", ")}
              {d.project.manager ? `. Project manager: ${d.project.manager}` : ""}
            </p>
          </div>
          <div className="rpt-masthead-side">
            <strong>Progress report{d.reportNo ? ` ${d.reportNo}` : ""}</strong>
            <span>{formatDateRange(d.period.from, d.period.to)}</span>
          </div>
        </header>
        <div className="rpt-answer">
          <HealthBadge health={kpiHealthToKey(s.health)} className="rpt-health-badge" />
          <p>{headline(d)}</p>
        </div>
        <div className="rpt-figures">
          <Figure
            label="Work done"
            value={s.taskCount ? `${s.pctComplete}%` : "—"}
            sub={s.taskCount ? `${Math.round(s.plannedPct)}% planned${s.progressAsOf ? ` by ${formatIsoDate(s.progressAsOf)}` : ""}` : "No tasks yet"}
            bad={s.taskCount > 0 && s.svPts < -5}
          />
          <Figure
            label="Spent"
            value={money ? headlineMoney(d.cost.totals.actual) : "—"}
            sub={s.budgetUsedPct == null ? "No budget set" : `${Math.round(s.budgetUsedPct)}% of ${headlineMoney(d.cost.totals.revised)}`}
          />
          <Figure
            label="Planned finish"
            value={formatIsoDate(f.planned)}
            sub={
              f.days == null || !f.target
                ? "No completion date to compare"
                : f.days === 0
                  ? `On ${f.targetName}`
                  : `${days(Math.abs(f.days))} ${f.days > 0 ? "after" : "before"} ${f.targetName}, ${formatIsoDate(f.target)}`
            }
            bad={(f.days ?? 0) > 0}
          />
          <Figure
            label="Forecast cost"
            value={money ? headlineMoney(d.cost.totals.forecast) : "—"}
            sub={
              !money || d.cost.totals.revised <= 0
                ? "No budget set"
                : Math.round(over) === 0
                  ? "On budget"
                  : `${headlineMoney(Math.abs(over))} ${over > 0 ? "over" : "under"} budget`
            }
            bad={money && d.cost.totals.revised > 0 && Math.round(over) > 0}
          />
        </div>
        <Part title="Decisions needed">
          {asks.length ? (
            <>
              <List head={["What", "Why now", "Who", "Due"]}>
                {asks.slice(0, MAX_DECISIONS).map((a, i) => (
                  <tr key={i}>
                    <td>{a.what}</td>
                    <td>{a.why}</td>
                    <td>{a.who}</td>
                    <td className={`rpt-nowrap${a.late ? " rpt-neg" : ""}`}>{a.due}</td>
                  </tr>
                ))}
              </List>
              <More n={asks.length - MAX_DECISIONS} what="decisions" />
            </>
          ) : (
            <p className="rpt-quiet">Nothing is waiting for a decision.</p>
          )}
        </Part>
        <Part title="Work done against plan">
          <ProgressCurve d={d} short={asks.length > 3} />
        </Part>
      </Page>

      <Page id="2" title={time.title} sub={time.sub} brief={!s.taskCount}>
        <TimeChart d={d} />
        {late.length ? (
          <Part title={waits ? "Late tasks, the ones that can go now first" : "Late tasks"}>
            <List head={["Task", "Who", "Was due", "Done", "Days late", ...(waits ? ["Waiting on"] : [])]} right={[3, 4]}>
              {late.slice(0, LATE_ROWS).map((t, i) => (
                <tr key={i}>
                  <td>{clip(t.title, 60)}</td>
                  <td>{t.assignee ?? "—"}</td>
                  <td className="rpt-nowrap">{formatIsoDate(t.end)}</td>
                  <td className="rpt-r">{t.progress}%</td>
                  <td className="rpt-r rpt-neg">{t.daysLate?.toLocaleString("en-US") ?? "—"}</td>
                  {waits ? (
                    <td>
                      {t.waitingOn?.length
                        ? `${clip(t.waitingOn[0]!, 32)}${t.waitingOn.length > 1 ? ` and ${t.waitingOn.length - 1} more` : ""}`
                        : "Nothing: can go now"}
                    </td>
                  ) : null}
                </tr>
              ))}
            </List>
            <More n={late.length - LATE_ROWS} what="late tasks" />
          </Part>
        ) : null}
        {contractLate ? (
          <p className="rpt-quiet">
            {countOf(contractLate, "contract task is", "contract tasks are")} late too. The dates are on page 3.
          </p>
        ) : null}
        {milestones.length ? (
          <Part title="Next milestones">
            <List head={["Milestone", "Baseline", "Now", "Difference"]}>
              {milestones.slice(0, MILESTONE_ROWS).map((x, i) => (
                <tr key={i}>
                  <td>{x.title}</td>
                  <td>{formatIsoDate(x.baselineDate)}</td>
                  <td>{formatIsoDate(x.date)}</td>
                  <td className={x.daysLate || (x.varianceDays ?? 0) > 0 ? "rpt-neg" : undefined}>
                    {x.daysLate ? `${days(x.daysLate)} late` : x.varianceDays == null ? "—" : x.varianceDays === 0 ? "As planned" : `${days(Math.abs(x.varianceDays))} ${x.varianceDays > 0 ? "later" : "earlier"}`}
                  </td>
                </tr>
              ))}
            </List>
            {missed ? (
              <p className="rpt-more">
                {countOf(missed, "milestone has", "milestones have")} passed the date without being finished. The full list is in the appendix.
              </p>
            ) : (
              <More n={milestones.length - MILESTONE_ROWS} what="milestones" />
            )}
          </Part>
        ) : null}
        {s.taskCount ? (
          <Part title="Next three weeks">
            {next.length ? (
              <>
                <List head={["Task", "Who", "Dates"]}>
                  {next.slice(0, NEXT_ROWS).map((t, i) => (
                    <tr key={i}>
                      <td>{clip(t.title, 60)}</td>
                      <td>{t.assignee ?? "—"}</td>
                      <td>{formatDateRange(shownStart(t.start, t.end), t.end)}</td>
                    </tr>
                  ))}
                </List>
                <More n={next.length - NEXT_ROWS} what="tasks" />
              </>
            ) : (
              <p className="rpt-quiet">No task is planned in this window.</p>
            )}
          </Part>
        ) : null}
        {finished.length ? (
          <Part title="Finished in this period">
            <p>
              {finished.slice(0, 5).map((t) => clip(t.title, 60)).join(", ")}
              {finished.length > 5 ? ` and ${finished.length - 5} more` : ""}.
            </p>
          </Part>
        ) : null}
        {s.taskCount ? (
          <Part title="How far to trust these dates" note>
            <p>{trustNote(d).join(" ")}</p>
          </Part>
        ) : null}
      </Page>

      <Page id="3" title={moneyHead.title} sub={moneyHead.sub} brief={!money && !c}>
        {money && cost.length ? (
          <>
            <CostBars rows={cost} />
            <List head={[unit === 1 ? "Cost code, TT$" : "Cost code, TT$ thousands", "Budget", "Ordered", "Spent", "Forecast", "Difference"]} right={[1, 2, 3, 4, 5]}>
              {cost.map((l) => (
                <tr key={l.key}>
                  <td>{clip(l.name, unit === 1 ? 36 : 28)}</td>
                  <td className="rpt-r">{amount(l.revised)}</td>
                  <td className="rpt-r">{amount(l.committed)}</td>
                  <td className="rpt-r">{amount(l.actual)}</td>
                  <td className="rpt-r">{amount(l.forecast)}</td>
                  <td className="rpt-r"><Difference budget={l.revised} forecast={l.forecast} unit={unit} /></td>
                </tr>
              ))}
              <tr className="rpt-sum">
                <td>Total</td>
                <td className="rpt-r">{amount(d.cost.totals.revised)}</td>
                <td className="rpt-r">{amount(d.cost.totals.committed)}</td>
                <td className="rpt-r">{amount(d.cost.totals.actual)}</td>
                <td className="rpt-r">{amount(d.cost.totals.forecast)}</td>
                <td className="rpt-r"><Difference budget={d.cost.totals.revised} forecast={d.cost.totals.forecast} unit={unit} /></td>
              </tr>
            </List>
          </>
        ) : null}
        {s.cpi != null && d.cost.totals.revised > 0 ? (
          <div className="rpt-part--note rpt-two">
            <div>
              <div className="rpt-figure-label">Forecast by cost code</div>
              <div className="rpt-two-value">{wholeMoney(d.cost.totals.forecast)}</div>
              <p>What the team expects each code to cost.</p>
            </div>
            <div>
              <div className="rpt-figure-label">If work keeps costing what it has so far</div>
              <div className="rpt-two-value">{wholeMoney(d.cost.evm.eac)}</div>
              <p>Budget divided by cost performance (CPI {s.cpi.toFixed(2)}).</p>
            </div>
          </div>
        ) : null}
        {c ? (
          <>
            <PageHeading
              title={contractTitle(terms)}
              sub={[
                `${[c.title, c.reference].filter(Boolean).join(", ")}. We are the ${sideLabel(c.ourSide)}.`,
                c.acceptedAmount ? `Accepted amount ${wholeMoney(c.acceptedAmount, c.currency ?? "TTD")}.` : "",
                c.eotDaysGranted ? `${days(c.eotDaysGranted)} of extra time granted.` : "",
                c.certified || c.paid
                  ? `Certified ${wholeMoney(c.certified, c.currency ?? "TTD")}, paid ${wholeMoney(c.paid, c.currency ?? "TTD")}.`
                  : "",
              ].filter(Boolean).join(" ")}
            />
            {terms.length ? (
              <>
                <List head={["Item", "Who acts", "Due", "Standing"]}>
                  {terms.slice(0, MAX_CONTRACT_LINES).map((t, i) => (
                    <tr key={i}>
                      <td>
                        {t.item}
                        {t.detail ? <div className="rpt-detail">{t.detail}</div> : null}
                      </td>
                      <td>{t.actor}</td>
                      <td className="rpt-nowrap">{formatIsoDate(t.due)}</td>
                      <td className={t.tone === "late" ? "rpt-neg" : t.tone === "soon" ? "rpt-soon" : undefined}>{t.standing}</td>
                    </tr>
                  ))}
                </List>
                <More n={terms.length - MAX_CONTRACT_LINES} what="dates" />
              </>
            ) : (
              <p className="rpt-quiet">No contract date falls in the next two weeks.</p>
            )}
          </>
        ) : null}
      </Page>

      <Page
        id="4"
        title={risks.length ? `${countOf(Math.min(risks.length, MAX_RISKS), "risk")} to manage` : "No other risks were found"}
        sub={
          risks.length
            ? late.length
              ? "Late tasks are on page 2 and are not repeated here."
              : undefined
            : "The project’s records were checked for open incidents, unpaid certificates, late deliveries and missing site diaries."
        }
      >
        {risks.length ? (
          <>
            <List head={["Risk", "What it could do", "Next step", "Who"]}>
              {risks.slice(0, MAX_RISKS).map((r, i) => (
                <tr key={i}>
                  <td>{r.risk}</td>
                  <td>{r.effect}</td>
                  <td>{r.next}</td>
                  <td>{r.who}</td>
                </tr>
              ))}
            </List>
            <More n={risks.length - MAX_RISKS} what="risks" />
          </>
        ) : null}
        {assessment || notes ? (
          <Part title="From the project team">
            <Notes text={[assessment, notes].filter(Boolean).join("\n\n")} />
          </Part>
        ) : null}
        <Part title="On site">
          <div className={photo ? "rpt-site" : undefined}>
            {photo ? (
              <figure className="rpt-site-photo">
                {/* eslint-disable-next-line @next/next/no-img-element -- print/PDF needs plain <img> */}
                <img src={photo.url!} alt={photo.caption} />
                <figcaption>
                  {photo.caption}. {photo.takenBy}, {formatDate(photo.takenAt)}
                </figcaption>
              </figure>
            ) : null}
            <div>
              {site.length ? (
                <>
                  <List head={["Open item", "Where it stands"]}>
                    {site.slice(0, SITE_ROWS).map((x, i) => (
                      <tr key={i}>
                        <td>{x.item}</td>
                        <td>{x.state}</td>
                      </tr>
                    ))}
                  </List>
                  <More n={site.length - SITE_ROWS} what="items" />
                </>
              ) : (
                <p>No RFI, submittal or punch item is open.</p>
              )}
              <p className="rpt-quiet">{diaryNote(d)}</p>
            </div>
          </div>
        </Part>
        <Part title="What this report leaves out">
          <p className="rpt-quiet">
            The full lists of tasks, costs, contract records, orders and site records are in the appendix
            {showAppendix ? " that follows" : ", a separate file"}. Figures are as they stood on{" "}
            {formatDate(d.generatedAt, { withTime: true })}. Report ID {runId}.
          </p>
        </Part>
        <Part title="Sign-off">
          <div className="rpt-signs" data-report-block="signoff">
            {[
              ["Prepared by", d.generatedBy, formatDate(d.generatedAt)],
              ["Reviewed by", "", ""],
              ["Approved by", "", ""],
            ].map(([role, name, date]) => (
              <div key={role}>
                <span>{role}</span>
                <b>{name}{date ? <small>{date}</small> : null}</b>
                <span>Name, signature, date</span>
              </div>
            ))}
          </div>
        </Part>
      </Page>
    </div>
  );
}
