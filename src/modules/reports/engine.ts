import { projectBudgetTotals } from "@/modules/budget/store";
import { projectKpis, sCurvePoints } from "@/lib/dashboard/kpis";
import { listDailyLogs } from "@/modules/field/daily-logs";
import { listPhotos } from "@/modules/field/photos";
import {
  ensureFieldControlSeed,
  listChangeOrders,
  listPunch,
  listRfis,
  listSubmittals,
} from "@/modules/field-control/store";
import { getProject } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";
import { formatMoney } from "@/lib/format";

export type ReportKind =
  | "weekly_progress"
  | "procurement_status"
  | "budget_summary"
  | "field_control_register";

export function renderReportHtml(
  kind: ReportKind,
  projectId: string
): { title: string; html: string } {
  const project = getProject(projectId);
  const name = project?.name ?? projectId;
  const tasks = listTasks(projectId);
  const kpis = projectKpis(tasks);
  const budget = projectBudgetTotals(projectId);
  const logs = listDailyLogs(projectId).slice(0, 5);
  const photos = listPhotos(projectId).slice(0, 4);
  const curve = sCurvePoints(tasks);

  if (kind === "budget_summary") {
    return {
      title: `Budget summary — ${name}`,
      html: `<h1>Budget summary</h1><p>${name}</p>
      <ul>
        <li>Revised: ${formatMoney(budget.revised)}</li>
        <li>Committed: ${formatMoney(budget.committed)}</li>
        <li>Actual: ${formatMoney(budget.actual)}</li>
        <li>Forecast: ${formatMoney(budget.forecast)}</li>
      </ul>`,
    };
  }

  if (kind === "procurement_status") {
    return {
      title: `Procurement status — ${name}`,
      html: `<h1>Procurement status</h1><p>${name}</p>
      <p>See /procurement/dashboard for live KPIs. Committed ${formatMoney(budget.committed)}.</p>`,
    };
  }

  if (kind === "field_control_register") {
    ensureFieldControlSeed();
    const rfis = listRfis(projectId);
    const subs = listSubmittals(projectId);
    const cos = listChangeOrders(projectId);
    const punch = listPunch(projectId);
    return {
      title: `RFI / Submittal / CO / Punch register — ${name}`,
      html: `<h1>Field control register</h1><p>${name}</p>
      <h2>RFIs (${rfis.length})</h2>
      <ul>${rfis.map((r) => `<li>${r.number} ${r.subject} — ${r.status}</li>`).join("") || "<li>None</li>"}</ul>
      <h2>Submittals (${subs.length})</h2>
      <ul>${subs.map((s) => `<li>${s.number} ${s.title} — ${s.status}</li>`).join("") || "<li>None</li>"}</ul>
      <h2>Change orders (${cos.length})</h2>
      <ul>${cos.map((c) => `<li>${c.number} ${c.title} — ${formatMoney(c.amount_base)} — ${c.status}</li>`).join("") || "<li>None</li>"}</ul>
      <h2>Punch (${punch.length})</h2>
      <ul>${punch.map((p) => `<li>${p.title} @ ${p.location} — ${p.status}</li>`).join("") || "<li>None</li>"}</ul>`,
    };
  }

  // weekly_progress default
  return {
    title: `Weekly progress — ${name}`,
    html: `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Weekly progress</title>
    <style>body{font-family:Georgia,serif;padding:24px;color:#1a1a1a}
    h1{color:#1a3a2a}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:6px;text-align:left}
    .muted{color:#666;font-size:12px}</style></head><body>
    <h1>PM-TU · Weekly progress</h1>
    <p><strong>${name}</strong></p>
    <p class="muted">Generated ${new Date().toISOString()} · America/Port_of_Spain</p>
    <h2>Health</h2>
    <ul>
      <li>% complete: ${kpis.pctComplete}%</li>
      <li>Health: ${kpis.health}</li>
      <li>Tasks done: ${kpis.doneCount}/${kpis.taskCount}</li>
      <li>Budget forecast: ${formatMoney(budget.forecast)}</li>
    </ul>
    <h2>S-curve snapshot</h2>
    <table><thead><tr><th>Date</th><th>Planned %</th><th>Actual %</th></tr></thead>
    <tbody>${curve
      .map(
        (p) =>
          `<tr><td>${p.date}</td><td>${p.planned}</td><td>${p.actual}</td></tr>`
      )
      .join("")}</tbody></table>
    <h2>Recent daily logs</h2>
    <ul>${logs.map((l) => `<li>${l.log_date}: ${l.summary} (${l.weather})</li>`).join("") || "<li>None</li>"}</ul>
    <h2>Photos</h2>
    <p>${photos.length} photo(s) on file (latest: ${photos[0]?.caption ?? "—"}).</p>
    </body></html>`,
  };
}
