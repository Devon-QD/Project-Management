import { html } from "@/lib/html/escape";
import { formatDate, formatIsoDate, formatMoney } from "@/modules/reports/format";
import { plainMentions } from "@/modules/mentions/plain";
import type { ProjectReportData } from "@/modules/reports/types";

const HEALTH_LABEL = { green: "On track", amber: "At risk", red: "Delayed", na: "No data" } as const;
const HEALTH_COLOR = { green: "#15803d", amber: "#c2410c", red: "#b91c1c", na: "#52525b" } as const;

/**
 * Summary e-mail / stored run HTML. Every interpolated value is escaped by
 * the `html` template; the full report lives at `reportUrl`.
 */
export function renderReportEmailHtml(
  d: ProjectReportData,
  opts: { narrative: string; reportUrl: string }
): string {
  const s = d.summary;
  const rows: [string, string][] = [
    ["% complete", `${s.pctComplete}% (planned ${Math.round(s.plannedPct)}%)`],
    ["Schedule variance", s.taskCount ? `${s.svPts > 0 ? "+" : ""}${s.svPts} pts (${s.svDays} days)` : "—"],
    ["Budget used", s.budgetUsedPct == null ? "—" : `${s.budgetUsedPct}% (${formatMoney(s.actual)} of ${formatMoney(s.bac)})`],
    ["Open issues", String(s.openIssues.total)],
  ];
  const risks = d.risks.slice(0, 5);
  return html`<!DOCTYPE html><html><head><meta charset="utf-8"/><title>${d.project.name} report</title></head>
<body style="font-family:Arial,Helvetica,sans-serif;color:#111827;margin:0;padding:24px;background:#ffffff">
<p style="margin:0;font-size:12px;color:#4b5563">EdgeProjects · Project report · ${d.project.code}</p>
<h1 style="margin:4px 0 2px;font-size:22px;color:#0f766e">${d.project.name}</h1>
<p style="margin:0 0 12px;font-size:13px;color:#4b5563">Period ${formatIsoDate(d.period.from)} – ${formatIsoDate(d.period.to)} · status as of ${formatIsoDate(d.asOf)} · generated ${formatDate(d.generatedAt, { withTime: true })} (America/Port_of_Spain)</p>
<p style="margin:0 0 12px;font-size:15px;font-weight:bold;color:${HEALTH_COLOR[s.health]}">Health: ${HEALTH_LABEL[s.health]}</p>
<p style="margin:0 0 12px;font-size:13px">${s.healthReasons.join("; ")}</p>
<table style="border-collapse:collapse;font-size:13px;margin-bottom:16px">${rows.map(
    ([k, v]) =>
      html`<tr><th style="text-align:left;padding:4px 12px 4px 0;border-bottom:1px solid #d1d5db">${k}</th><td style="padding:4px 0;border-bottom:1px solid #d1d5db">${v}</td></tr>`
  )}</table>
${plainMentions(opts.narrative)
    .split(/\n{2,}/)
    .map((p) => html`<p style="font-size:13px;line-height:1.5;margin:0 0 10px">${p}</p>`)}
${risks.length
    ? html`<h2 style="font-size:15px;margin:16px 0 6px">Top risks</h2><ul style="font-size:13px;margin:0;padding-left:18px">${risks.map(
        (r) => html`<li><strong>${r.title}</strong> (${r.severity}) — ${r.detail}</li>`
      )}</ul>`
    : ""}
<p style="margin-top:20px;font-size:13px"><a href="${opts.reportUrl}" style="color:#0f766e">Open the full report</a> (charts, PDF and CSV downloads).</p>
</body></html>`.value;
}
