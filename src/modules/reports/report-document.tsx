import { tcpi } from "@/lib/evm";
import { type EarnedSchedule, formatDaysVariance } from "@/lib/evm/earned-schedule";
import type { ReactNode } from "react";

import { HealthBadge } from "@/components/health-badge";
import {
  ProgressFill,
  healthTone,
  kpiHealthToKey,
} from "@/components/progress-fill";
import { formatVariance } from "@/modules/tasks/overdue";
import { cssString } from "@/lib/html/escape";
import { formatDate, formatIsoDate, formatMoney } from "@/lib/format";
import { STATUS_LABEL } from "@/modules/schedule/gantt-model";
import {
  CostByCodeChart,
  CostTrendChart,
  Donut,
  MiniGantt,
  SCurveChart,
} from "@/modules/reports/report-charts";
import { includedBlocks, includedSections } from "@/modules/reports/coverage";
import {
  SECURITY_KINDS,
  VARIATION_KINDS,
  sideLabel,
} from "@/modules/contracts/vocabulary";
import { CashFlowChart } from "@/modules/budget/cash-flow-chart";
import type {
  CertificateSnap,
  ClaimSnap,
  ContractReportSnap,
  EotSnap,
  EpisodeSnap,
  FieldValueSnap,
  ProjectReportData,
  SecuritySnap,
  StatementSnap,
  TaskSnap,
  VariationSnap,
} from "@/modules/reports/types";
import { INDICATOR_ICONS, type IndicatorIcon as IndicatorIconId } from "@/lib/formula/indicators";
import { IndicatorIcon } from "@/modules/custom-fields/indicator-icon";

import "./report.css";
import { statusLabel } from "@/lib/status-label";

export type ReportMeta = {
  runId: string;
  narrative: string;
  notes: string;
  textUpdatedAt: string | null;
  textUpdatedBy: string | null;
};

const PO_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending_approval: "Pending approval",
  approved: "Approved",
  sent: "Sent",
  partially_received: "Partially received",
  received: "Received",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

const CO_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  executed: "Executed",
};

const CERT_KIND: Record<string, string> = {
  advance: "Advance",
  interim: "IPC",
  completion: "Completion",
  final: "Final",
};
const CERT_STATUS: Record<string, string> = {
  draft: "Draft",
  certified: "Certified",
  paid: "Paid",
};
const STM_STATUS: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  certified: "Certified",
  paid: "Paid",
};
const VARIATION_KIND = Object.fromEntries(
  VARIATION_KINDS.map((k) => [k.value, k.label])
);
const SECURITY_KIND = Object.fromEntries(
  SECURITY_KINDS.map((k) => [k.value, k.label])
);

function earnedScheduleCells(es: EarnedSchedule | null): (readonly [string, string])[] {
  return [
    ["SPI(t)", es ? es.spiT.toFixed(2) : "—"],
    ["Earned schedule", es ? `${es.es.toFixed(1)} days` : "—"],
    ["Time passed", es ? `${es.at.toFixed(1)} of ${es.plannedDays} days` : "—"],
    ["SV(t)", es ? formatDaysVariance(es.svT) : "—"],
  ];
}

function taskStatus(s: string) {
  return STATUS_LABEL[s as keyof typeof STATUS_LABEL] ?? s;
}

function signed(n: number, digits = 1) {
  const v = Number(n.toFixed(digits));
  return `${v > 0 ? "+" : ""}${v}`;
}

/** Running header/footer for print (CSS @page margin boxes). */
function PageChrome({
  d,
  paper,
}: {
  d: ProjectReportData;
  paper: "A4" | "Letter" | null;
}) {
  const left = cssString(`EdgeProjects · ${d.project.code} · ${d.project.name}`);
  const right = cssString(
    `Generated ${formatDate(d.generatedAt, { withTime: true })} (America/Port_of_Spain)`
  );
  const css = `@page{${paper ? `size:${paper};` : ""}margin:18mm 14mm 18mm 14mm;
@top-left{content:${left};font:600 8pt Arial,Helvetica,sans-serif;color:#111827}
@top-right{content:${right};font:8pt Arial,Helvetica,sans-serif;color:#374151}
@bottom-left{content:${cssString(`Status as of ${formatIsoDate(d.asOf)}`)};font:8pt Arial,Helvetica,sans-serif;color:#374151}
@bottom-right{content:"Page " counter(page) " of " counter(pages);font:600 8pt Arial,Helvetica,sans-serif;color:#111827}}`;
  return <style dangerouslySetInnerHTML={{ __html: css }} />;
}

function Section({
  n,
  title,
  children,
  id,
  block,
}: {
  n: number;
  title: string;
  children: ReactNode;
  id: string;
  block?: string;
}) {
  return (
    <section
      className="rpt-section"
      aria-labelledby={id}
      data-report-block={block}
      data-report-section={id}
    >
      <div className="rpt-keep">
        <h2 id={id} className="rpt-h2">
          <span className="rpt-h2-n">{n}</span> {title}
        </h2>
      </div>
      {children}
    </section>
  );
}

function SubTable({
  title,
  block,
  csv,
  children,
}: {
  title: string;
  block: string;
  csv?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rpt-block" data-report-block={block}>
      <h3 className="rpt-h3">
        {title} {csv}
      </h3>
      {children}
    </div>
  );
}

function Kpi({
  label,
  children,
  sub,
}: {
  label: string;
  children: ReactNode;
  sub?: ReactNode;
}) {
  return (
    <div className="rpt-kpi">
      <p className="rpt-kpi-label">{label}</p>
      <div className="rpt-kpi-value">{children}</div>
      {sub ? <div className="rpt-kpi-sub">{sub}</div> : null}
    </div>
  );
}

function Paragraphs({ text, empty }: { text: string; empty: string }) {
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (!paras.length) return <p className="rpt-empty">{empty}</p>;
  return (
    <>
      {paras.map((p, i) => (
        <p key={i} className="rpt-para">
          {p}
        </p>
      ))}
    </>
  );
}

const EPISODE_LEVEL_WORD = { at_risk: "At risk", blocked: "Blocked" } as const;
const EPISODE_ENTRY_WORD = {
  open: "Started",
  note: "Note",
  level: "Changed",
  target: "Date moved",
  close: "Ended",
} as const;
const EPISODE_CLOSE_WORD: Record<string, string> = {
  on_track: "Back on track",
  status: "Status changed",
  done: "Task done",
  cancelled: "Task cancelled",
  na: "Marked N/A",
};

/**
 * At risk / Blocked episodes in the period (1.46.0), under Assessment and
 * notes: generated from the snapshot, not editable, so it is always there.
 */
function EpisodeTable({ rows, periodEnd }: { rows: EpisodeSnap[]; periodEnd: string }) {
  return (
    <div className="rpt-block" data-testid="report-episodes">
      <h3 className="rpt-h3">At risk and blocked this period</h3>
      <p className="rpt-fine">
        Every task that was at risk or blocked at any time in the period, as it
        stood on {formatIsoDate(periodEnd)}, with the notes written in the
        period.
      </p>
      <table className="rpt-table">
        <thead>
          <tr>
            <th>Task</th>
            <th>Health</th>
            <th>Since</th>
            <th>Back on track by</th>
            <th>At period end</th>
            <th>Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => (
            <tr key={e.episodeId} data-episode-open={e.open ? "true" : "false"}>
              <td>
                {e.wbs ? <span className="rpt-muted">{e.wbs} </span> : null}
                {e.title}
                {e.assignee ? <div className="rpt-fine">{e.assignee}</div> : null}
              </td>
              <td>{EPISODE_LEVEL_WORD[e.level]}</td>
              <td className="rpt-num">{formatIsoDate(e.since)}</td>
              <td className="rpt-num">
                {e.target ? formatIsoDate(e.target) : <span className="rpt-muted">Not set</span>}
                {e.targetMoves ? (
                  <div className="rpt-fine">
                    moved {e.targetMoves} time{e.targetMoves === 1 ? "" : "s"}
                  </div>
                ) : null}
              </td>
              <td>
                {e.open ? (
                  e.daysPast > 0 ? (
                    <span className="rpt-neg">
                      Open, {e.daysPast} day{e.daysPast === 1 ? "" : "s"} past
                    </span>
                  ) : (
                    "Open"
                  )
                ) : (
                  <>
                    {EPISODE_CLOSE_WORD[e.closeReason ?? "on_track"] ?? "Ended"}{" "}
                    {e.closedOn ? formatIsoDate(e.closedOn) : ""}
                  </>
                )}
              </td>
              <td>
                {e.openingNote && !e.entries.some((x) => x.kind === "open") ? (
                  <div className="rpt-fine">Started: {e.openingNote}</div>
                ) : null}
                {e.entries.length ? (
                  e.entries.map((x, i) => (
                    <div key={i}>
                      <span className="rpt-muted">
                        {formatIsoDate(x.date)} · {EPISODE_ENTRY_WORD[x.kind]}
                        {x.kind === "level" && x.level ? ` to ${EPISODE_LEVEL_WORD[x.level]}` : ""}
                        {x.kind === "target" && x.target ? ` to ${formatIsoDate(x.target)}` : ""}
                        {x.by ? ` · ${x.by}` : ""}:
                      </span>{" "}
                      {x.note || "—"}
                    </div>
                  ))
                ) : (
                  <span className="rpt-muted">No notes in the period.</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TaskTable({
  rows,
  empty,
  lateCol,
  whyCol,
}: {
  rows: TaskSnap[];
  empty: string;
  lateCol?: boolean;
  /** At-risk reason: the latest status pulse, or a late delivery. */
  whyCol?: boolean;
}) {
  if (!rows.length) return <p className="rpt-empty">{empty}</p>;
  return (
    <table className="rpt-table">
      <thead>
        <tr>
          <th>WBS</th>
          <th>Task</th>
          <th>Start</th>
          <th>Finish</th>
          <th>Status</th>
          <th className="rpt-w-progress">Progress</th>
          {lateCol ? <th className="rpt-num">Days late</th> : null}
          {whyCol ? <th>Why</th> : null}
          <th className="rpt-num">Var. vs baseline</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((t, i) => (
          <tr key={i}>
            <td className="tabular-nums">{t.wbs || "—"}</td>
            <td>
              {t.title}
              {t.critical ? (
                <span className="rpt-tag rpt-tag--critical">Critical</span>
              ) : null}
              {t.atRisk ? (
                <span className="rpt-tag rpt-tag--at-risk">At risk</span>
              ) : null}
            </td>
            <td>{formatIsoDate(t.start)}</td>
            <td>{formatIsoDate(t.end)}</td>
            <td>{taskStatus(t.status)}</td>
            <td>
              <ProgressFill
                value={t.progress}
                layout="inline"
                tone={t.status === "done" ? "success" : "default"}
                label={
                  t.qtyPlanned && t.qtyPlanned > 0
                    ? `${t.qtyMeasured ?? 0} / ${t.qtyPlanned} ${t.qtyUnit ?? "qty"}`.trim()
                    : undefined
                }
              />
              {t.qtyPlanned && t.qtyPlanned > 0 ? (
                <div className="rpt-fine">
                  {t.qtyMeasured ?? 0} / {t.qtyPlanned} {t.qtyUnit ?? "qty"}
                </div>
              ) : null}
            </td>
            {lateCol ? <td className="rpt-num">{t.daysLate ?? "—"}</td> : null}
            {whyCol ? (
              <td>
                {t.risk ? (
                  <>
                    <b>{t.risk.label}</b>
                    {t.risk.note ? `: ${t.risk.note}` : null}
                    {t.risk.by || t.risk.on ? (
                      <div className="rpt-fine">
                        {[t.risk.by, t.risk.on ? formatIsoDate(t.risk.on) : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    ) : null}
                  </>
                ) : (
                  "—"
                )}
              </td>
            ) : null}
            <td
              className={
                t.varianceDays && t.varianceDays > 0
                  ? "rpt-num rpt-neg"
                  : "rpt-num"
              }
            >
              {formatVariance(t.varianceDays ?? null)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ContractRegisters({
  c,
  csv,
}: {
  c: ContractReportSnap;
  csv: (table: string) => ReactNode;
}) {
  const statements = c.statements ?? [];
  const certificates = c.certificates ?? [];
  const variations = c.variations ?? [];
  const eot = c.eot ?? [];
  const securities = c.securities ?? [];
  const claims = c.claims ?? [];
  const takingOver = c.takingOver ?? [];
  const dnp = c.dnp ?? [];
  return (
    <>
      {statements.length ? (
        <SubTable
          title="Statements"
          block="contract.payments"
          csv={csv("statements")}
        >
          <table className="rpt-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Kind</th>
                <th>Period</th>
                <th>Status</th>
                <th className="rpt-num">Amount</th>
                <th className="rpt-num">Retention</th>
                <th>Submitted</th>
              </tr>
            </thead>
            <tbody>
              {statements.map((s: StatementSnap) => (
                <tr key={s.number}>
                  <td>{s.number}</td>
                  <td>{s.kind ? (CERT_KIND[s.kind] ?? s.kind) : "—"}</td>
                  <td>
                    {s.period}
                    {s.periodEnd ? ` · ${formatIsoDate(s.periodEnd)}` : ""}
                  </td>
                  <td>{STM_STATUS[s.status] ?? s.status}</td>
                  <td className="rpt-num">{formatMoney(s.amount)}</td>
                  <td className="rpt-num">{formatMoney(s.retention)}</td>
                  <td>{formatIsoDate(s.submitted)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SubTable>
      ) : null}
      {certificates.length ? (
        <SubTable
          title="Payment certificates (IPC)"
          block="contract.ipc"
          csv={csv("certificates")}
        >
          <table className="rpt-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Kind</th>
                <th>Statement</th>
                <th>Status</th>
                <th className="rpt-num">Certified</th>
                <th className="rpt-num">Retention</th>
                <th className="rpt-num">Adv. rec.</th>
                <th className="rpt-num">Delay dam.</th>
                <th className="rpt-num">Net</th>
                <th>Pay due</th>
                <th className="rpt-num">Paid</th>
              </tr>
            </thead>
            <tbody>
              {certificates.map((x: CertificateSnap) => (
                <tr key={x.number}>
                  <td>{x.number}</td>
                  <td>{CERT_KIND[x.kind] ?? x.kind}</td>
                  <td>{x.statementNumber ?? "—"}</td>
                  <td>{CERT_STATUS[x.status] ?? x.status}</td>
                  <td className="rpt-num">{formatMoney(x.amountCertified)}</td>
                  <td className="rpt-num">{formatMoney(x.retention)}</td>
                  <td className="rpt-num">{formatMoney(x.advanceRecovery)}</td>
                  <td className="rpt-num">{formatMoney(x.delayDamages)}</td>
                  <td className="rpt-num">{formatMoney(x.net)}</td>
                  <td>{formatIsoDate(x.payDue)}</td>
                  <td className="rpt-num">
                    {x.paidAmount == null ? "—" : formatMoney(x.paidAmount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </SubTable>
      ) : null}
      {variations.length ? (
        <SubTable
          title="Variations"
          block="contract.variations"
          csv={csv("variations")}
        >
          <table className="rpt-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Title</th>
                <th>Kind</th>
                <th>Status</th>
                <th className="rpt-num">Amount</th>
                <th className="rpt-num">Days</th>
                <th>Instructed</th>
              </tr>
            </thead>
            <tbody>
              {variations.map((v: VariationSnap) => (
                <tr key={v.number}>
                  <td>{v.number}</td>
                  <td>
                    {v.title}
                    {v.costCode ? (
                      <div className="rpt-fine">{v.costCode}</div>
                    ) : null}
                  </td>
                  <td>{v.kind ? (VARIATION_KIND[v.kind] ?? v.kind) : "—"}</td>
                  <td>{CO_STATUS_LABEL[v.status] ?? v.status}</td>
                  <td className="rpt-num">{formatMoney(v.amount)}</td>
                  <td className="rpt-num">+{v.scheduleDays}</td>
                  <td>{formatIsoDate(v.instructedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SubTable>
      ) : null}
      {eot.length ? (
        <SubTable
          title="Extensions of time"
          block="contract.eot"
          csv={csv("eot")}
        >
          <table className="rpt-table">
            <thead>
              <tr>
                <th>No.</th>
                <th className="rpt-num">Days granted</th>
                <th>New completion</th>
                <th>Approved</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {eot.map((r: EotSnap) => (
                <tr key={r.number}>
                  <td>{r.number}</td>
                  <td className="rpt-num">+{r.daysGranted}</td>
                  <td>{formatIsoDate(r.newCompletion)}</td>
                  <td>{formatIsoDate(r.approvedAt)}</td>
                  <td>{r.notes ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SubTable>
      ) : null}
      {securities.length ? (
        <SubTable
          title="Securities"
          block="contract.securities"
          csv={csv("securities")}
        >
          <table className="rpt-table">
            <thead>
              <tr>
                <th>Kind</th>
                <th>Issuer</th>
                <th className="rpt-num">Amount</th>
                <th>Issued</th>
                <th>Expires</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {securities.map((s: SecuritySnap, i) => (
                <tr key={`${s.kind}-${i}`}>
                  <td>{SECURITY_KIND[s.kind] ?? s.kind}</td>
                  <td>{s.issuer}</td>
                  <td className="rpt-num">{formatMoney(s.amount)}</td>
                  <td>{formatIsoDate(s.issuedAt)}</td>
                  <td
                    className={
                      s.daysToExpiry != null && s.daysToExpiry <= 30
                        ? "rpt-neg"
                        : ""
                    }
                  >
                    {formatIsoDate(s.expiresAt)}
                    {s.daysToExpiry != null ? ` (${s.daysToExpiry} d)` : ""}
                  </td>
                  <td>{statusLabel(s.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SubTable>
      ) : null}
      {claims.length ? (
        <SubTable title="Claims" block="contract.claims" csv={csv("claims")}>
          <table className="rpt-table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Claimant</th>
                <th>Kind</th>
                <th>Summary</th>
                <th>Aware</th>
                <th>Status</th>
                <th className="rpt-num">Amount</th>
                <th className="rpt-num">Days</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((cl: ClaimSnap) => (
                <tr key={cl.number}>
                  <td>{cl.number}</td>
                  <td className="capitalize">{cl.claimant}</td>
                  <td>{cl.kind}</td>
                  <td>{cl.summary}</td>
                  <td>{formatIsoDate(cl.awareDate)}</td>
                  <td>{statusLabel(cl.status)}</td>
                  <td className="rpt-num">
                    {cl.claimedAmount == null
                      ? "—"
                      : formatMoney(cl.claimedAmount)}
                  </td>
                  <td className="rpt-num">{cl.claimedDays ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </SubTable>
      ) : null}
      {takingOver.length || dnp.length ? (
        <SubTable
          title="Taking-over and DNP"
          block="contract.takingOver"
          csv={csv("taking_over")}
        >
          <table className="rpt-table">
            <thead>
              <tr>
                <th>Kind</th>
                <th>Ref</th>
                <th>Start</th>
                <th>End</th>
                <th>Notes</th>
              </tr>
            </thead>
            <tbody>
              {takingOver.map((e) => (
                <tr key={e.number}>
                  <td>Taking-Over</td>
                  <td>
                    {e.number} · {statusLabel(e.status)}
                  </td>
                  <td>{formatIsoDate(e.appliedAt)}</td>
                  <td>{formatIsoDate(e.issuedAt)}</td>
                  <td>—</td>
                </tr>
              ))}
              {dnp.map((x, i) => (
                <tr key={`dnp-${i}`}>
                  <td>DNP</td>
                  <td>{statusLabel(x.status)}</td>
                  <td>{formatIsoDate(x.start)}</td>
                  <td>{formatIsoDate(x.expires)}</td>
                  <td>
                    {x.durationDays} d
                    {x.pcDue ? ` · PC due ${formatIsoDate(x.pcDue)}` : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </SubTable>
      ) : null}
    </>
  );
}

export function ReportDocument({
  data: d,
  meta,
  mode,
  paper = null,
  narrativeEditor,
  csvHref,
}: {
  data: ProjectReportData;
  meta: ReportMeta;
  mode: "screen" | "print";
  paper?: "A4" | "Letter" | null;
  /** Screen only: editable narrative + notes (client component). */
  narrativeEditor?: ReactNode;
  /** Screen only: CSV download URL builder. */
  csvHref?: (table: string) => string;
}) {
  const s = d.summary;
  const healthKey = kpiHealthToKey(s.health);
  const blocks = includedBlocks(d);
  const sections = includedSections(d);
  let n = 1;
  const next = () => {
    n += 1;
    return n;
  };
  const csv = (table: string) =>
    csvHref && mode === "screen" ? (
      <a className="rpt-csv" href={csvHref(table)} download>
        CSV
      </a>
    ) : null;
  const svText = s.taskCount === 0 ? "—" : `${signed(s.svPts)} pts`;

  return (
    <article
      className={`pm-report pm-report--${mode}`}
      data-report-run={meta.runId}
      data-slot="report-coverage"
      data-report-blocks={blocks.join(" ")}
      data-report-sections={sections.join(" ")}
    >
      <PageChrome d={d} paper={paper} />

      {/* 1 Cover / executive summary */}
      <header className="rpt-cover">
        <div className="rpt-cover-top">
          <div>
            <p className="rpt-eyebrow">EdgeProjects · Project report</p>
            <h1 className="rpt-h1">{d.project.name}</h1>
            <p className="rpt-sub">
              {d.project.code}
              {d.project.client ? ` · Client: ${d.project.client}` : ""}
              {d.project.manager ? ` · PM: ${d.project.manager}` : ""}
              {d.project.site_address
                ? ` · Site: ${d.project.site_address}`
                : ""}
            </p>
          </div>
          <div className="rpt-health">
            <span className="rpt-kpi-label">Health</span>
            <HealthBadge health={healthKey} className="rpt-health-badge" />
          </div>
        </div>
        <h2 className="rpt-h2">
          <span className="rpt-h2-n">1</span> Executive summary
        </h2>
        <dl className="rpt-facts">
          <div>
            <dt>Reporting period</dt>
            <dd>
              {formatIsoDate(d.period.from)} – {formatIsoDate(d.period.to)}
            </dd>
          </div>
          <div>
            <dt>Status as of</dt>
            <dd>{formatIsoDate(d.asOf)}</dd>
          </div>
          <div>
            <dt>Project dates</dt>
            <dd>
              {d.project.start_date || d.project.end_date
                ? `${formatIsoDate(d.project.start_date)} – ${formatIsoDate(d.project.end_date)}`
                : "Not set"}
            </dd>
          </div>
          <div>
            <dt>Generated</dt>
            <dd>
              {formatDate(d.generatedAt, { withTime: true })} AST by{" "}
              {d.generatedBy}
            </dd>
          </div>
          {d.project.site_address ? (
            <div>
              <dt>Site</dt>
              <dd>{d.project.site_address}</dd>
            </div>
          ) : null}
        </dl>
        <p className="rpt-health-reason">
          <strong>
            Why{" "}
            {healthKey === "no_data"
              ? "no rating"
              : `“${HEALTH_WORDS[s.health]}”`}
            :
          </strong>{" "}
          {s.healthReasons.join("; ")}
        </p>
        <div className="rpt-kpis">
          <Kpi
            label="% complete"
            sub={
              s.taskCount ? `Planned ${Math.round(s.plannedPct)}%` : "No tasks"
            }
          >
            <ProgressFill value={s.pctComplete} tone={healthTone(s.health)} />
          </Kpi>
          <Kpi
            label="Schedule variance"
            sub={
              s.taskCount
                ? `${signed(s.svDays, 0)} days · SPI ${s.spi.toFixed(2)}${
                    s.progressAsOf ? ` · to status date ${formatIsoDate(s.progressAsOf)}` : ""
                  }`
                : "No tasks"
            }
          >
            <span className={s.svPts < 0 ? "rpt-neg" : ""}>{svText}</span>
          </Kpi>
          <Kpi
            label="Budget used"
            sub={
              s.bac > 0
                ? `${formatMoney(s.actual)} of ${formatMoney(s.bac)}`
                : "No budget"
            }
          >
            {s.budgetUsedPct == null ? (
              <span>—</span>
            ) : (
              <ProgressFill
                value={s.budgetUsedPct}
                tone={s.cpi != null && s.cpi < 0.95 ? "warning" : "default"}
              />
            )}
          </Kpi>
          <Kpi
            label="Open issues"
            sub={`RFI ${s.openIssues.rfis} · Sub ${s.openIssues.submittals} · Punch ${s.openIssues.punch} · CO ${s.openIssues.changeOrders} · Overdue ${s.openIssues.overdueTasks}`}
          >
            <span>{s.openIssues.total}</span>
          </Kpi>
        </div>
      </header>

      {d.contract ? (
        <Section
          n={next()}
          id="rpt-contract"
          title="Contract status"
          block="contract.summary"
        >
          <p className="rpt-fine">
            {d.contract.title ?? "Contract"} · {d.contract.reference} ·{" "}
            {sideLabel(d.contract.ourSide)}
            {d.contract.acceptedAmount
              ? ` · Accepted ${formatMoney(d.contract.acceptedAmount, d.contract.currency ?? "TTD")}`
              : ""}
            {d.contract.currentCompletion
              ? ` · Time for completion ${formatIsoDate(d.contract.currentCompletion)}`
              : ""}
          </p>
          <div className="rpt-kpis">
            <Kpi label="Our side">
              <span>{sideLabel(d.contract.ourSide)}</span>
            </Kpi>
            <Kpi label="Claims at time-bar risk">
              <span>{d.contract.claimsAtRisk}</span>
            </Kpi>
            <Kpi label="Certified vs paid">
              <span>
                {formatMoney(
                  d.contract.certified,
                  d.contract.currency ?? "TTD"
                )}{" "}
                / {formatMoney(d.contract.paid, d.contract.currency ?? "TTD")}
              </span>
            </Kpi>
            <Kpi label="EOT granted">
              <span>{d.contract.eotDaysGranted} d</span>
            </Kpi>
          </div>
          <div className="rpt-kpis">
            <Kpi label="Retention held">
              <span>
                {formatMoney(
                  d.contract.retentionHeld,
                  d.contract.currency ?? "TTD"
                )}
              </span>
            </Kpi>
            <Kpi label="Unpaid certified">
              <span>
                {formatMoney(
                  d.contract.unpaidCertified ?? 0,
                  d.contract.currency ?? "TTD"
                )}
              </span>
            </Kpi>
            <Kpi label="Variations pending">
              <span>
                {formatMoney(
                  d.contract.variationsPending,
                  d.contract.currency ?? "TTD"
                )}
              </span>
            </Kpi>
            <Kpi label="Variations approved">
              <span>
                {formatMoney(
                  d.contract.variationsApproved ?? 0,
                  d.contract.currency ?? "TTD"
                )}
              </span>
            </Kpi>
          </div>
          {csv("contract")}
          <ContractRegisters c={d.contract} csv={csv} />
          {d.contract.deadlinesDue14.length ? (
            <SubTable
              title="Deadlines in the next 14 days"
              block="contract.deadlines"
            >
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Deadline</th>
                    <th>Due</th>
                    <th>Whose</th>
                    <th>If missed</th>
                  </tr>
                </thead>
                <tbody>
                  {d.contract.deadlinesDue14.map((x, i) => (
                    <tr key={i}>
                      <td>{x.ruleKey}</td>
                      <td>{formatIsoDate(x.due)}</td>
                      <td>{x.ours ? "Ours" : "Theirs"}</td>
                      <td>
                        {x.consequence && x.consequence !== "none"
                          ? x.consequence.replace(/_/g, " ")
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </SubTable>
          ) : null}
        </Section>
      ) : null}

      <Section
        n={next()}
        id="rpt-assessment"
        title="Assessment and notes"
        block="assessment"
      >
        {mode === "screen" && narrativeEditor ? (
          <div className="rpt-screen-only">{narrativeEditor}</div>
        ) : null}
        <div
          className={
            mode === "screen" && narrativeEditor ? "rpt-print-only" : ""
          }
        >
          <Paragraphs text={meta.narrative} empty="No assessment written." />
          {d.episodes?.length ? (
            <EpisodeTable rows={d.episodes} periodEnd={d.asOf < d.period.to ? d.asOf : d.period.to} />
          ) : null}
          <h3 className="rpt-h3">Notes</h3>
          <Paragraphs text={meta.notes} empty="No additional notes." />
          {meta.textUpdatedAt ? (
            <p className="rpt-fine">
              Edited by {meta.textUpdatedBy ?? "—"} on{" "}
              {formatDate(meta.textUpdatedAt, { withTime: true })} AST.
            </p>
          ) : (
            <p className="rpt-fine">
              Assessment generated automatically from project data.
            </p>
          )}
        </div>
        {mode === "screen" && narrativeEditor && d.episodes?.length ? (
          <div className="rpt-screen-only">
            <EpisodeTable rows={d.episodes} periodEnd={d.asOf < d.period.to ? d.asOf : d.period.to} />
          </div>
        ) : null}
      </Section>

      {sections.includes("schedule") ? (
        <Section n={next()} id="rpt-schedule" title="Schedule" block="schedule">
          <p className="rpt-fine">
            Planned curve from{" "}
            {d.schedule.baselineName
              ? `baseline “${d.schedule.baselineName}”`
              : "current task dates (no baseline saved)"}
            ; progress weighted by task duration. Actual spreads each
            task&apos;s reported progress from its start (no progress history is
            stored) and equals % complete ({s.pctComplete}%) at the as-of date.
          </p>
          <div className="rpt-block">
            <h3 className="rpt-h3">S-curve: planned vs actual</h3>
            <SCurveChart
              curve={d.schedule.curve}
              history={d.schedule.history}
              asOf={d.asOf}
            />
          </div>
          <div className="rpt-block">
            <h3 className="rpt-h3">Schedule snapshot {csv("tasks")}</h3>
            <MiniGantt gantt={d.schedule.gantt} asOf={d.asOf} />
          </div>
          <div className="rpt-grid-2">
            <div className="rpt-block">
              <h3 className="rpt-h3">Milestones</h3>
              {d.schedule.milestones.length ? (
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th>Milestone</th>
                      <th>Baseline</th>
                      <th>Forecast</th>
                      <th className="rpt-num">Var. (days)</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.schedule.milestones.map((m, i) => (
                      <tr key={i}>
                        <td>{m.title}</td>
                        <td>{formatIsoDate(m.baselineDate)}</td>
                        <td>{formatIsoDate(m.date)}</td>
                        <td
                          className={`rpt-num ${m.varianceDays && m.varianceDays > 0 ? "rpt-neg" : ""}`}
                        >
                          {m.varianceDays == null
                            ? "—"
                            : signed(m.varianceDays, 0)}
                        </td>
                        <td>{taskStatus(m.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="rpt-empty">
                  No milestones (zero-duration tasks) defined.
                </p>
              )}
            </div>
            <div className="rpt-block">
              <h3 className="rpt-h3">Critical path</h3>
              {d.schedule.critical.length ? (
                <ol className="rpt-path">
                  {d.schedule.critical.map((t, i) => (
                    <li key={i}>
                      <span>{t.title}</span>
                      <span className="rpt-fine">
                        {formatIsoDate(t.start)} – {formatIsoDate(t.end)} ·{" "}
                        {t.progress}%
                      </span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="rpt-empty">No critical path (no dated tasks).</p>
              )}
            </div>
          </div>
          {d.schedule.overdue.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Overdue tasks</h3>
              <TaskTable
                rows={d.schedule.overdue}
                empty="No overdue tasks."
                lateCol
              />
            </div>
          ) : null}
          {d.schedule.atRisk?.length ? (
            <div className="rpt-block" data-testid="report-at-risk">
              <h3 className="rpt-h3">At-risk tasks</h3>
              <p className="rpt-fine">
                Flagged by a status pulse (At risk or Blocked) or a late
                delivery. Dates and percent complete are unchanged.
              </p>
              <TaskTable
                rows={d.schedule.atRisk}
                empty="No at-risk tasks."
                whyCol={d.schedule.atRisk.some((t) => t.risk !== undefined)}
              />
            </div>
          ) : null}
          {d.schedule.deadlines?.length ? (
            <div className="rpt-block" data-testid="report-deadlines">
              <h3 className="rpt-h3">Deadlines {csv("deadlines")}</h3>
              <p className="rpt-fine">
                Tasks finishing after their deadline, deadlines in the next
                three weeks, and deadlines met or missed in the period. A
                deadline never moves a task; working days follow each task&apos;s
                calendar.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>WBS</th>
                    <th>Task</th>
                    <th>Deadline</th>
                    <th>Finish</th>
                    <th>How it stands</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.deadlines.map((x, i) => (
                    <tr key={i}>
                      <td className="tabular-nums">{x.wbs || "—"}</td>
                      <td>
                        {x.title}
                        {x.critical ? (
                          <span className="rpt-tag rpt-tag--critical">Critical</span>
                        ) : null}
                      </td>
                      <td>
                        {formatIsoDate(x.deadline)}
                        {x.source === "contract" ? (
                          <div className="rpt-fine">from contract</div>
                        ) : null}
                      </td>
                      <td>{formatIsoDate(x.finish)}</td>
                      <td className={x.state === "late" || x.state === "missed" ? "rpt-neg" : undefined}>
                        {x.text}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.schedule.recurring?.length ? (
            <div className="rpt-block" data-testid="report-recurring">
              <h3 className="rpt-h3">Recurring tasks {csv("recurring")}</h3>
              <p className="rpt-fine">
                Meetings, walks and inspections that repeat: occurrences due and
                done in the period, open ones already past their date, and the
                next one.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>WBS</th>
                    <th>Recurring task</th>
                    <th>In period</th>
                    <th>Overdue</th>
                    <th>Next</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.recurring.map((x, i) => (
                    <tr key={i}>
                      <td className="tabular-nums">{x.wbs || "—"}</td>
                      <td>
                        {x.title}
                        <div className="rpt-fine">
                          {x.pattern} · {x.done} of {x.total} done
                        </div>
                      </td>
                      <td className="tabular-nums">
                        {x.dueInPeriod ? `${x.doneInPeriod} of ${x.dueInPeriod} done` : "—"}
                      </td>
                      <td className={x.overdue ? "rpt-neg" : undefined}>
                        {x.overdue ? (
                          <>
                            {x.overdue}
                            <div className="rpt-fine">
                              {x.overdueTitles.join(", ")}
                              {x.overdue > x.overdueTitles.length ? ", …" : ""}
                            </div>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {x.next ? (
                          <>
                            {formatIsoDate(x.next.date)}
                            <div className="rpt-fine">{x.next.title}</div>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.schedule.customFields ? (
            <div className="rpt-block" data-testid="report-custom-fields">
              <h3 className="rpt-h3">Custom fields</h3>
              <p className="rpt-fine">
                Your own fields, worked out when this report was made. Task
                counts are work tasks; summary tasks are left out.
              </p>
              {d.schedule.customFields.project.length ? (
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th>Project field</th>
                      <th>Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.schedule.customFields.project.map((f, i) => (
                      <tr key={i}>
                        <td>
                          {f.label}
                          {f.formula ? <div className="rpt-fine">{f.formula}</div> : null}
                        </td>
                        <td>
                          <ReportFieldValue value={f.value} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
              {d.schedule.customFields.task.length ? (
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th>Task field</th>
                      <th>Tasks by indicator</th>
                      <th>Flagged tasks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.schedule.customFields.task.map((f, i) => (
                      <tr key={i}>
                        <td>
                          {f.label}
                          {f.formula ? <div className="rpt-fine">{f.formula}</div> : null}
                        </td>
                        <td>
                          {f.icons.length || f.errors ? (
                            <span className="rpt-icons">
                              {f.icons.map((x) => (
                                <span key={x.icon} className="rpt-icon-count" title={x.label}>
                                  <ReportIcon icon={x.icon} /> {x.count}
                                </span>
                              ))}
                              {f.errors ? (
                                <span className="rpt-neg rpt-icon-count">#ERROR {f.errors}</span>
                              ) : null}
                            </span>
                          ) : (
                            <span className="rpt-fine">{f.withValue} with a value</span>
                          )}
                        </td>
                        <td>
                          {f.flagged ? (
                            <>
                              <ReportIcon icon={f.flagged.icon} />{" "}
                              {f.flagged.tasks
                                .map((t) => `${t.wbs ? `${t.wbs} ` : ""}${t.title}${t.text ? ` (${t.text})` : ""}`)
                                .join(", ")}
                              {f.flagged.more ? `, and ${f.flagged.more} more` : ""}
                            </>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}
            </div>
          ) : null}
          {d.schedule.pauses?.length ? (
            <div className="rpt-block" data-testid="report-pauses">
              <h3 className="rpt-h3">Paused tasks {csv("pauses")}</h3>
              <p className="rpt-fine">
                Split tasks: pauses in the period, under way, or starting in the
                next three weeks. No work is planned in a pause; the task&apos;s
                later work moved after it. Working days follow each task&apos;s
                calendar.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>WBS</th>
                    <th>Task</th>
                    <th>Paused</th>
                    <th>Why</th>
                    <th>Task finish</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.pauses.map((x, i) => (
                    <tr key={i}>
                      <td className="tabular-nums">{x.wbs || "—"}</td>
                      <td>
                        {x.title}
                        {x.critical ? (
                          <span className="rpt-tag rpt-tag--critical">Critical</span>
                        ) : null}
                      </td>
                      <td>
                        {formatIsoDate(x.from)}
                        {x.to !== x.from ? ` – ${formatIsoDate(x.to)}` : ""}
                        <div className="rpt-fine">
                          {x.days} working day{x.days === 1 ? "" : "s"}
                          {x.when === "now" ? " · paused now" : x.when === "past" ? " · over" : ""}
                        </div>
                      </td>
                      <td>
                        {x.reason || "—"}
                        {x.byLevelling ? <div className="rpt-fine">by resource levelling</div> : null}
                      </td>
                      <td>{formatIsoDate(x.finish)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.schedule.lookahead.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Next three weeks</h3>
              <TaskTable
                rows={d.schedule.lookahead}
                empty="Nothing in the next three weeks."
              />
            </div>
          ) : null}
          {d.schedule.completedInPeriod?.length ? (
            <div className="rpt-block" data-testid="report-completed-in-period">
              <h3 className="rpt-h3">Completed / closed in period</h3>
              <p className="rpt-fine">
                Tasks marked done or cancelled with completion date between{" "}
                {formatIsoDate(d.period.from)} and {formatIsoDate(d.period.to)}.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>WBS</th>
                    <th>Task</th>
                    <th>Completed</th>
                    <th>Status</th>
                    <th>Finish</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.completedInPeriod.map((t, i) => (
                    <tr key={i}>
                      <td className="tabular-nums">{t.wbs || "—"}</td>
                      <td>{t.title}</td>
                      <td>{formatIsoDate(t.completedOn)}</td>
                      <td>{taskStatus(t.status)}</td>
                      <td>{formatIsoDate(t.end)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.schedule.peopleWorkload?.length ? (
            <div className="rpt-block" data-testid="report-people-workload">
              <h3 className="rpt-h3">People workload</h3>
              <p className="rpt-fine">
                Estimate hours vs weekly capacity for the report period. Distinct
                from MSP resource overallocation.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th className="rpt-num">Load (h)</th>
                    <th className="rpt-num">Capacity (h)</th>
                    <th className="rpt-num">Load %</th>
                    <th>Band</th>
                    <th className="rpt-num">Tasks</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.peopleWorkload.map((p, i) => (
                    <tr key={i}>
                      <td>{p.personName}</td>
                      <td className="rpt-num">{p.loadHours}</td>
                      <td className="rpt-num">
                        {p.capacityHours == null ? "—" : p.capacityHours}
                      </td>
                      <td
                        className={`rpt-num ${p.band === "over" ? "rpt-neg" : ""}`}
                      >
                        {p.pct == null ? "—" : `${p.pct}%`}
                      </td>
                      <td>{p.band}</td>
                      <td className="rpt-num">{p.taskCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.schedule.finishBand ? (
            <div className="rpt-block" data-testid="report-finish-band">
              <h3 className="rpt-h3">Insights finish band</h3>
              <p className="rpt-fine">
                Throughput forecast for {d.schedule.finishBand.remaining}{" "}
                remaining task
                {d.schedule.finishBand.remaining === 1 ? "" : "s"} (not schedule
                duration / CPM).
              </p>
              <div className="rpt-kpis">
                <div className="rpt-kpi">
                  <div className="rpt-kpi-label">P50</div>
                  <div className="rpt-kpi-value">
                    {d.schedule.finishBand.p50Weeks} wk
                  </div>
                  <div className="rpt-kpi-sub">
                    by {formatIsoDate(d.schedule.finishBand.p50Date)}
                  </div>
                </div>
                <div className="rpt-kpi">
                  <div className="rpt-kpi-label">P85</div>
                  <div className="rpt-kpi-value">
                    {d.schedule.finishBand.p85Weeks} wk
                  </div>
                  <div className="rpt-kpi-sub">
                    by {formatIsoDate(d.schedule.finishBand.p85Date)}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
          {d.schedule.whatIf?.count ? (
            <div className="rpt-block" data-testid="report-whatif">
              <h3 className="rpt-h3">What-if overlay</h3>
              <p className="rpt-fine">
                Scenario “{d.schedule.whatIf.name}” on {d.schedule.whatIf.count}{" "}
                task{d.schedule.whatIf.count === 1 ? "" : "s"}. Stored dates are
                unchanged until Promote.
              </p>
            </div>
          ) : null}
          {d.schedule.hours ? (
            <div className="rpt-block" data-testid="report-hours">
              <h3 className="rpt-h3">Hours this period {csv("hours")}</h3>
              <p className="rpt-fine">
                Planned hours by day ({formatIsoDate(d.schedule.hours.from)} to{" "}
                {formatIsoDate(d.schedule.hours.to)}), with work contours and
                hours typed in the usage grid, against approved timesheet hours
                booked before {formatIsoDate(d.schedule.hours.statusDate)}.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Resource</th>
                    <th className="rpt-num">Planned h</th>
                    <th className="rpt-num">Actual h</th>
                    <th className="rpt-num">Difference</th>
                    <th className="rpt-num">Planned cost</th>
                    <th className="rpt-num">Over-allocated days</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.hours.rows.map((r, i) => {
                    const diff = Math.round((r.actualHours - r.plannedHours) * 10) / 10;
                    return (
                      <tr key={`${r.resourceName}-${i}`}>
                        <td>{r.resourceName}</td>
                        <td className="rpt-num">{r.plannedHours}</td>
                        <td className="rpt-num">{r.actualHours}</td>
                        <td className={`rpt-num ${diff > 0 ? "rpt-neg" : ""}`}>
                          {diff > 0 ? `+${diff}` : diff}
                        </td>
                        <td className="rpt-num">{formatMoney(r.plannedCost)}</td>
                        <td className={`rpt-num ${r.overDays > 0 ? "rpt-neg" : ""}`}>
                          {r.overDays || "—"}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="rpt-total">
                    <td>Total</td>
                    <td className="rpt-num">{d.schedule.hours.plannedHours}</td>
                    <td className="rpt-num">{d.schedule.hours.actualHours}</td>
                    <td className="rpt-num">
                      {Math.round((d.schedule.hours.actualHours - d.schedule.hours.plannedHours) * 10) / 10}
                    </td>
                    <td className="rpt-num">{formatMoney(d.schedule.hours.plannedCost)}</td>
                    <td className="rpt-num" />
                  </tr>
                </tbody>
              </table>
              {d.schedule.hours.unmatchedActualHours > 0 ? (
                <p className="rpt-fine">
                  {d.schedule.hours.unmatchedActualHours} more approved hours were
                  booked to tasks under names that match no resource.
                </p>
              ) : null}
            </div>
          ) : null}
          {d.schedule.overallocation?.length ? (
            <div className="rpt-block" data-testid="report-overallocation">
              <h3 className="rpt-h3">Resource overallocation</h3>
              <p className="rpt-fine">
                Assignment units vs max units per day. Not levelling — display
                only. Stored dates are unchanged.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Resource</th>
                    <th>Date</th>
                    <th>Units</th>
                    <th>Max</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.overallocation.slice(0, 40).map((c, i) => (
                    <tr key={`${c.resourceName}-${c.date}-${i}`}>
                      <td>{c.resourceName}</td>
                      <td>{formatIsoDate(c.date)}</td>
                      <td className="rpt-num">{c.units}</td>
                      <td className="rpt-num">{c.maxUnits}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {d.schedule.overallocation.length > 40 ? (
                <p className="rpt-fine">
                  +{d.schedule.overallocation.length - 40} more overallocated
                  days
                </p>
              ) : null}
            </div>
          ) : null}
          {d.schedule.interfaces?.length ? (
            <div className="rpt-block" data-testid="report-interfaces">
              <h3 className="rpt-h3">Interface links</h3>
              <p className="rpt-fine">
                Cross-project FS/SS/FF/SF on a master. CPM overlay does not
                change stored dates.
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Master</th>
                    <th>Predecessor</th>
                    <th>Link</th>
                    <th>Successor</th>
                    <th>CPM overlay</th>
                  </tr>
                </thead>
                <tbody>
                  {d.schedule.interfaces.map((l, i) => (
                    <tr key={i}>
                      <td>{l.masterName}</td>
                      <td>
                        {l.predProject} · {l.predTitle}
                      </td>
                      <td>{l.label}</td>
                      <td>
                        {l.succProject} · {l.succTitle}
                      </td>
                      <td>
                        {l.overlayStart && l.overlayFinish
                          ? `${formatIsoDate(l.overlayStart)} – ${formatIsoDate(l.overlayFinish)} (dates unchanged)`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ) : null}

      {sections.includes("cost") ? (
        <Section n={next()} id="rpt-cost" title="Cost" block="cost">
          <div className="rpt-evm">
            {(
              [
                ["BAC", formatMoney(d.cost.evm.bac)],
                ["PV", formatMoney(d.cost.evm.pv)],
                ["EV", formatMoney(d.cost.evm.ev)],
                ["AC", formatMoney(d.cost.evm.ac)],
                ["SPI", d.cost.evm.pv > 0 ? d.cost.evm.spi.toFixed(2) : "—"],
                ["CPI", s.cpi == null ? "—" : d.cost.evm.cpi.toFixed(2)],
                ["TCPI", tcpi(d.cost.evm)?.toFixed(2) ?? "—"],
                ["SV", formatMoney(d.cost.evm.sv)],
                ["CV", s.cpi == null ? "—" : formatMoney(d.cost.evm.cv)],
                ["EAC", s.cpi == null ? "—" : formatMoney(d.cost.evm.eac)],
                ["ETC", s.cpi == null ? "—" : formatMoney(d.cost.evm.etc)],
                ["VAC", s.cpi == null ? "—" : formatMoney(d.cost.evm.vac)],
                // Absent on runs made before Earned Schedule was added.
                ...(d.cost.evm.earned === undefined
                  ? []
                  : earnedScheduleCells(d.cost.evm.earned)),
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="rpt-evm-cell">
                <span className="rpt-kpi-label">{k}</span>
                <span className="rpt-evm-v">{v}</span>
              </div>
            ))}
          </div>
          <p className="rpt-fine">
            PV = BAC × planned % at the as-of date (baseline dates); EV = BAC ×
            % complete; AC = posted cost entries.{" "}
            {d.cost.evm.earned
              ? "Earned schedule is the day of the plan the work done has reached; SPI(t) = earned schedule ÷ time passed. "
              : ""}
            {d.cost.periodSpend > 0
              ? `${formatMoney(d.cost.periodSpend)} posted in this period.`
              : "Nothing posted in this period."}
          </p>
          {d.cost.warnings.length ? (
            <ul className="rpt-warnings" aria-label="Budget warnings">
              {d.cost.warnings.map((w, i) => (
                <li
                  key={i}
                  className={w.severity === "info" ? "rpt-muted" : ""}
                >
                  <strong>{w.severity === "info" ? "Note" : "Warning"}:</strong>{" "}
                  {w.message}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="rpt-block">
            <h3 className="rpt-h3">
              Budget, committed and actual by cost code {csv("budget")}
            </h3>
            <CostByCodeChart lines={d.cost.lines} />
            {d.cost.lines.length ? (
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Cost code</th>
                    <th className="rpt-num">Original</th>
                    <th className="rpt-num">Revised</th>
                    <th className="rpt-num">Committed</th>
                    <th className="rpt-num">Actual</th>
                    <th className="rpt-num">Forecast</th>
                    <th className="rpt-num">Available</th>
                    {d.cost.scheduleCost ? (
                      <th className="rpt-num">Schedule cost</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {d.cost.lines.map((l) => (
                    <tr key={l.id}>
                      <td>
                        {l.code} {l.name}
                        {l.unbudgeted ? (
                          <span className="rpt-tag rpt-tag--warn">
                            No budget line
                          </span>
                        ) : null}
                      </td>
                      <td className="rpt-num">{formatMoney(l.original)}</td>
                      <td className="rpt-num">{formatMoney(l.revised)}</td>
                      <td className="rpt-num">{formatMoney(l.committed)}</td>
                      <td className="rpt-num">{formatMoney(l.actual)}</td>
                      <td
                        className={`rpt-num ${l.forecast > l.revised ? "rpt-neg" : ""}`}
                      >
                        {formatMoney(l.forecast)}
                      </td>
                      <td
                        className={`rpt-num ${l.available < 0 ? "rpt-neg" : ""}`}
                      >
                        {formatMoney(l.available)}
                      </td>
                      {d.cost.scheduleCost ? (
                        <td
                          className={`rpt-num ${
                            (d.cost.scheduleCost.byCostCodeId[l.cost_code_id] ?? 0) > l.revised
                              ? "rpt-neg"
                              : ""
                          }`}
                        >
                          {formatMoney(d.cost.scheduleCost.byCostCodeId[l.cost_code_id] ?? 0)}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                  <tr className="rpt-total">
                    <td>Total</td>
                    <td className="rpt-num">
                      {formatMoney(d.cost.totals.original)}
                    </td>
                    <td className="rpt-num">
                      {formatMoney(d.cost.totals.revised)}
                    </td>
                    <td className="rpt-num">
                      {formatMoney(d.cost.totals.committed)}
                    </td>
                    <td className="rpt-num">
                      {formatMoney(d.cost.totals.actual)}
                    </td>
                    <td className="rpt-num">
                      {formatMoney(d.cost.totals.forecast)}
                    </td>
                    <td className="rpt-num">
                      {formatMoney(
                        d.cost.totals.revised - d.cost.totals.committed
                      )}
                    </td>
                    {d.cost.scheduleCost ? (
                      <td
                        className={`rpt-num ${
                          d.cost.scheduleCost.total > d.cost.totals.revised
                            ? "rpt-neg"
                            : ""
                        }`}
                      >
                        {formatMoney(d.cost.scheduleCost.total)}
                      </td>
                    ) : null}
                  </tr>
                </tbody>
              </table>
            ) : null}
            {d.cost.scheduleCost ? (
              <p className="rpt-fine" data-testid="report-schedule-cost">
                Schedule cost is what the schedule&apos;s resources cost on each
                code (hours × the rate in force each day, materials and cost per
                use): {formatMoney(d.cost.scheduleCost.total)} in all
                {d.cost.scheduleCost.noBudgetLine > 0
                  ? `, of which ${formatMoney(d.cost.scheduleCost.noBudgetLine)} is on codes with no budget line`
                  : ""}
                {d.cost.scheduleCost.uncoded > 0
                  ? `${d.cost.scheduleCost.noBudgetLine > 0 ? " and" : ", of which"} ${formatMoney(d.cost.scheduleCost.uncoded)} has no cost code`
                  : ""}
                .
              </p>
            ) : null}
          </div>
          <div className="rpt-block">
            <h3 className="rpt-h3">Cost trend</h3>
            <CostTrendChart
              trend={d.cost.trend}
              pvCurve={d.cost.pvCurve}
              ev={d.cost.evm.ev}
              bac={d.cost.evm.bac}
              asOf={d.asOf}
            />
          </div>
          {d.cost.cashFlow?.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">
                Cash-flow (budget + PO dates
                {d.cost.cashFlow.some((p) => (p.scheduled ?? 0) > 0)
                  ? " + schedule cost"
                  : ""}
                )
              </h3>
              <CashFlowChart points={d.cost.cashFlow} className="rpt-chart rpt-chart--animate" />
            </div>
          ) : null}
          {d.cost.changeOrders.length && !d.contract ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Change orders {csv("change_orders")}</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Title</th>
                    <th>Cost code</th>
                    <th>Status</th>
                    <th className="rpt-num">Amount</th>
                    <th className="rpt-num">Days</th>
                  </tr>
                </thead>
                <tbody>
                  {d.cost.changeOrders.map((c) => (
                    <tr key={c.number}>
                      <td>{c.number}</td>
                      <td>{c.title}</td>
                      <td>
                        {c.costCode ?? (
                          <span className="rpt-muted">Not allocated</span>
                        )}
                      </td>
                      <td>{CO_STATUS_LABEL[c.status] ?? c.status}</td>
                      <td className="rpt-num">{formatMoney(c.amount)}</td>
                      <td className="rpt-num">+{c.scheduleDays}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ) : null}

      {sections.includes("procurement") ? (
        <Section
          n={next()}
          id="rpt-procurement"
          title="Procurement"
          block="procurement"
        >
          {d.procurement.packages.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Packages: phases A–H {csv("packages")}</h3>
              <table className="rpt-table rpt-table--phases">
                <thead>
                  <tr>
                    <th>Package</th>
                    {d.procurement.packages[0]!.phases.map((p) => (
                      <th key={p.id} title={p.name} className="rpt-center">
                        {p.id}
                      </th>
                    ))}
                    <th>Current / next</th>
                  </tr>
                </thead>
                <tbody>
                  {d.procurement.packages.map((pkg) => (
                    <tr key={pkg.id}>
                      <td>
                        <strong>{pkg.title}</strong>
                        <div className="rpt-fine">
                          {pkg.method} · {statusLabel(pkg.status)}
                          {pkg.task ? ` · ${pkg.task}` : ""}
                        </div>
                      </td>
                      {pkg.phases.map((p) => (
                        <td
                          key={p.id}
                          className={`rpt-phase rpt-phase--${p.status}`}
                          title={`${p.name}: ${p.done}/${p.total} steps`}
                        >
                          {p.total ? `${p.pct}%` : "n/a"}
                        </td>
                      ))}
                      <td>
                        {pkg.currentPhase ?? "Complete"}
                        {pkg.nextStep ? (
                          <div className="rpt-fine">
                            Next: {pkg.nextStep.label} (by{" "}
                            {formatIsoDate(pkg.nextStep.plannedEnd)})
                          </div>
                        ) : null}
                        {pkg.overdueSteps ? (
                          <div className="rpt-neg rpt-fine">
                            {pkg.overdueSteps} step(s) past planned end
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <div className="rpt-grid-2">
            {d.procurement.poStatus.length ? (
              <div className="rpt-block">
                <h3 className="rpt-h3">PO status {csv("pos")}</h3>
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th className="rpt-num">POs</th>
                      <th className="rpt-num">Value</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.procurement.poStatus.map((r) => (
                      <tr key={r.status}>
                        <td>{PO_STATUS_LABEL[r.status] ?? r.status}</td>
                        <td className="rpt-num">{r.count}</td>
                        <td className="rpt-num">{formatMoney(r.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {d.procurement.lateDeliveries.length ? (
              <div className="rpt-block">
                <h3 className="rpt-h3">Late deliveries</h3>
                <table className="rpt-table">
                  <thead>
                    <tr>
                      <th>PO</th>
                      <th>Supplier</th>
                      <th>Expected</th>
                      <th className="rpt-num">Days late</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.procurement.lateDeliveries.map((l, i) => (
                      <tr key={i}>
                        <td>{l.po}</td>
                        <td>{l.supplier}</td>
                        <td>{formatIsoDate(l.expected)}</td>
                        <td className="rpt-num rpt-neg">{l.daysLate}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
          {d.procurement.pos.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Purchase orders</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>PO</th>
                    <th>Supplier</th>
                    <th>Status</th>
                    <th>Expected</th>
                    <th className="rpt-num">Value (TT$)</th>
                  </tr>
                </thead>
                <tbody>
                  {d.procurement.pos.map((p) => (
                    <tr key={p.number}>
                      <td>{p.number}</td>
                      <td>{p.supplier}</td>
                      <td>{PO_STATUS_LABEL[p.status] ?? p.status}</td>
                      <td>{formatIsoDate(p.expected)}</td>
                      <td className="rpt-num">{formatMoney(p.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {(d.procurement.prs ?? []).length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Purchase requests {csv("prs")}</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Request</th>
                    <th>Status</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {(d.procurement.prs ?? []).map((p, i) => (
                    <tr key={i}>
                      <td>{p.title}</td>
                      <td>{statusLabel(p.status)}</td>
                      <td>{formatDate(p.created)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ) : null}

      {sections.includes("field") ? (
        <Section
          n={next()}
          id="rpt-field"
          title="Field and quality"
          block="field"
        >
          <div className="rpt-donuts">
            <Donut title="RFIs" items={d.field.rfis} />
            <Donut
              title="Submittals"
              items={d.field.submittals.filter(
                (x) =>
                  x.count ||
                  ["submitted", "under_review", "approved"].includes(x.status)
              )}
            />
            <Donut title="Punch list" items={d.field.punch} />
            <Donut title="Inspections" items={d.field.inspections} />
          </div>
          {d.field.pendingSubmittals?.length ? (
            <p className="rpt-fine">
              Submittals in review:{" "}
              {d.field.pendingSubmittals
                .map(
                  (s) =>
                    `${s.number} ${s.title}${
                      s.ballInCourt ? ` (BIC ${s.ballInCourt})` : ""
                    }${s.due ? ` due ${formatIsoDate(s.due)}` : ""}`
                )
                .join("; ")}
            </p>
          ) : null}
          {d.field.openRfis.length ? (
            <p className="rpt-fine">
              Open RFIs:{" "}
              {d.field.openRfis
                .map(
                  (r) =>
                    `${r.number} ${r.subject}${
                      r.ballInCourt ? ` (BIC ${r.ballInCourt})` : ""
                    }${r.due ? ` due ${formatIsoDate(r.due)}` : ""}`
                )
                .join("; ")}
            </p>
          ) : null}
          {d.field.logs.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Daily logs this period {csv("logs")}</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Weather</th>
                    <th className="rpt-num">Workforce</th>
                    <th className="rpt-num">Photos</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {d.field.logs.map((l, i) => (
                    <tr key={i}>
                      <td>{formatIsoDate(l.date)}</td>
                      <td>
                        {l.weather}
                        {l.temperatureC != null ? ` ${l.temperatureC}°C` : ""}
                        {l.windKmh != null ? ` ${l.windKmh} km/h` : ""}
                      </td>
                      <td className="rpt-num">{l.workforce}</td>
                      <td className="rpt-num">{l.photoCount ?? 0}</td>
                      <td>{l.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.field.labour?.entries ? (
            <div className="rpt-block" data-report-labour>
              <h3 className="rpt-h3">Labour &amp; plant this period</h3>
              <p className="rpt-fine">
                {d.field.labour.labourHours} labour h
                {d.field.labour.overtimeHours ? ` + ${d.field.labour.overtimeHours} overtime` : ""} ·{" "}
                {d.field.labour.plantHours} plant h · peak {d.field.labour.peakHeadcount} on site ·{" "}
                TTD {d.field.labour.cost.toLocaleString("en-TT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                {d.field.labour.unpriced ? ` (${d.field.labour.unpriced} entries without a rate)` : ""} ·{" "}
                {d.field.labour.approved}/{d.field.labour.entries} approved
              </p>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Trade / plant</th>
                    <th className="rpt-num">Hours</th>
                    <th className="rpt-num">Cost (TTD)</th>
                  </tr>
                </thead>
                <tbody>
                  {d.field.labour.byTrade.map((t) => (
                    <tr key={t.trade}>
                      <td>{t.trade}</td>
                      <td className="rpt-num">{t.hours}</td>
                      <td className="rpt-num">{t.cost.toLocaleString("en-TT", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.field.drawings?.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Drawing register</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Drawing</th>
                    <th>Current</th>
                    <th>Superseded</th>
                    <th>Tasks</th>
                  </tr>
                </thead>
                <tbody>
                  {d.field.drawings.map((g, i) => (
                    <tr key={i}>
                      <td>{g.title}</td>
                      <td>Rev {g.revision}</td>
                      <td>
                        {g.superseded.length
                          ? g.superseded.map((r) => `Rev ${r}`).join(", ")
                          : "—"}
                      </td>
                      <td>{g.tasks.length ? g.tasks.join("; ") : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.field.photos.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">
                Photos{" "}
                {d.field.photos.length && !d.field.photosInPeriod
                  ? "(none this period; latest shown)"
                  : ""}
              </h3>
              <ul className="rpt-photos">
                {d.field.photos.map((p, i) => (
                  <li key={i}>
                    {p.url ? (
                      // eslint-disable-next-line @next/next/no-img-element -- print/PDF needs plain <img>
                      <img src={p.url} alt={p.caption} />
                    ) : (
                      <div
                        className="rpt-photo-missing"
                        aria-label="Image file not stored"
                      >
                        Image not stored
                      </div>
                    )}
                    <span className="rpt-photo-cap">{p.caption}</span>
                    <span className="rpt-fine">
                      {formatDate(p.takenAt)} · {p.takenBy}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {(d.field.incidents ?? []).length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Safety incidents</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Incident</th>
                    <th>Severity</th>
                    <th>Status</th>
                    <th>Reported</th>
                  </tr>
                </thead>
                <tbody>
                  {(d.field.incidents ?? []).map((i, idx) => (
                    <tr key={idx}>
                      <td>{i.title}</td>
                      <td>{i.severity}</td>
                      <td>{statusLabel(i.status)}</td>
                      <td>{formatDate(i.reportedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ) : null}

      {sections.includes("risks") ? (
        <Section
          n={next()}
          id="rpt-risks"
          title="Risks and actions"
          block="risks"
        >
          {d.risks.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Risks {csv("risks")}</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Severity</th>
                    <th>Area</th>
                    <th>Item</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {d.risks.map((r, i) => (
                    <tr key={i}>
                      <td>
                        <span className={`rpt-sev rpt-sev--${r.severity}`}>
                          {r.severity}
                        </span>
                      </td>
                      <td>{r.category}</td>
                      <td>{r.title}</td>
                      <td>{r.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {d.actionItems.length ? (
            <div className="rpt-block">
              <h3 className="rpt-h3">Meeting action items</h3>
              <table className="rpt-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Meeting</th>
                    <th>Linked task</th>
                    <th>State</th>
                  </tr>
                </thead>
                <tbody>
                  {d.actionItems.map((a, i) => (
                    <tr key={i}>
                      <td>{a.item}</td>
                      <td>
                        {a.meeting}{" "}
                        <span className="rpt-fine">
                          {a.source === "note" ? `notes · ${formatIsoDate(a.date)}` : formatDate(a.date)}
                        </span>
                      </td>
                      <td>
                        {a.task
                          ? `${a.task} (${taskStatus(a.taskStatus ?? "")})`
                          : "—"}
                      </td>
                      <td>{a.open ? "Open" : "Closed"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Section>
      ) : null}

      <Section n={next()} id="rpt-signoff" title="Sign-off" block="signoff">
        <div className="rpt-signoff">
          {[
            ["Prepared by", d.generatedBy, formatDate(d.generatedAt)],
            ["Reviewed by", "", ""],
            ["Approved by", "", ""],
          ].map(([role, name, date]) => (
            <div key={role} className="rpt-sign">
              <p className="rpt-kpi-label">{role}</p>
              <p className="rpt-sign-line">
                <span>Name</span>
                <b>{name}</b>
              </p>
              <p className="rpt-sign-line">
                <span>Signature</span>
                <b />
              </p>
              <p className="rpt-sign-line">
                <span>Date</span>
                <b>{date}</b>
              </p>
            </div>
          ))}
        </div>
        <p className="rpt-fine">
          Report ID {meta.runId}. Figures are a snapshot of EdgeProjects data at
          generation time.
        </p>
      </Section>
    </article>
  );
}

const HEALTH_WORDS = {
  green: "On track",
  amber: "At risk",
  red: "Delayed",
  na: "No data",
} as const;

const REPORT_ICONS = new Set<string>(INDICATOR_ICONS);

/** An indicator icon in fixed print colours (unknown ids from old runs draw nothing). */
function ReportIcon({ icon }: { icon: string }) {
  if (!REPORT_ICONS.has(icon)) return null;
  return <IndicatorIcon icon={icon as IndicatorIconId} size={11} hex />;
}

function ReportFieldValue({ value }: { value: FieldValueSnap }) {
  if (value.error) {
    return (
      <span className="rpt-neg" title={value.error}>
        #ERROR <span className="rpt-fine">{value.error}</span>
      </span>
    );
  }
  return (
    <span className="rpt-icons">
      {value.icon ? <ReportIcon icon={value.icon} /> : null}
      {value.text ? <span>{value.text}</span> : null}
    </span>
  );
}
