import { rollUp } from "@/lib/schedule/cost-loading";
import { isoDay, tzDateIso } from "@/lib/schedule/progress";
import { projectScheduleCost } from "@/modules/budget/schedule-cost";
import { budgetLineRows } from "@/modules/budget/store";
import { listCostEntries } from "@/modules/budget/cost-entries";
import { COMMITTED_PO_STATUSES } from "@/modules/budget/ledger";
import { listPOs } from "@/modules/procurement/store";
import { getProject } from "@/modules/projects/store";

export type CashFlowPoint = {
  date: string;
  /** Revised budget spread evenly across the project months. */
  planned: number;
  committed: number;
  actual: number;
  /**
   * Cost-loaded schedule (resources × rates on the current task dates).
   * Absent when the schedule carries no cost.
   */
  scheduled?: number;
};

function monthStart(iso: string) {
  return `${iso.slice(0, 7)}-01`;
}

function addMonth(iso: string) {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const next = m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
  return `${String(next.y).padStart(4, "0")}-${String(next.m).padStart(2, "0")}-01`;
}

function poCashDate(po: {
  expected_delivery: string | null;
  approved_at: string | null;
  created_at: string;
}) {
  return (
    po.expected_delivery ||
    (po.approved_at ? po.approved_at.slice(0, 10) : null) ||
    po.created_at.slice(0, 10)
  );
}

/**
 * Cumulative cash-flow from revised budget (spread across project months),
 * the cost-loaded schedule by the month its work is planned, committed POs
 * at expected delivery (or approval/create) and actuals by cost-entry date.
 * No invented sample rows.
 */
export function projectCashFlow(projectId: string, asOf = tzDateIso()): CashFlowPoint[] {
  const project = getProject(projectId);
  if (!project) return [];
  const lines = budgetLineRows(projectId);
  const revised = lines.reduce((s, l) => s + l.revised_amount_base, 0);
  const start = project.start_date || asOf;
  const end = project.end_date || asOf;
  const months: string[] = [];
  let cursor = monthStart(start);
  const last = monthStart(end);
  while (cursor <= last && months.length < 60) {
    months.push(cursor);
    cursor = addMonth(cursor);
  }
  if (!months.length) months.push(monthStart(asOf));

  const plannedInc = new Map<string, number>();
  const n = months.length;
  const per = n ? revised / n : 0;
  for (const m of months) plannedInc.set(m, per);

  const committedInc = new Map<string, number>();
  for (const po of listPOs({ project_id: projectId })) {
    if (!COMMITTED_PO_STATUSES.includes(po.status)) continue;
    const d = monthStart(poCashDate(po));
    committedInc.set(d, (committedInc.get(d) ?? 0) + po.total_base);
    if (!months.includes(d)) months.push(d);
  }

  const schedule = projectScheduleCost(projectId, { today: asOf });
  const hasSchedule = schedule.total - schedule.undated > 0;
  const scheduledInc = new Map<string, number>();
  if (hasSchedule) {
    for (const m of rollUp(schedule.byDay, monthStart)) {
      scheduledInc.set(m.key, m.cost);
      if (!months.includes(m.key)) months.push(m.key);
    }
  }

  const actualInc = new Map<string, number>();
  for (const e of listCostEntries(projectId)) {
    const d = monthStart(e.entry_date);
    actualInc.set(d, (actualInc.get(d) ?? 0) + e.amount_base);
    if (!months.includes(d)) months.push(d);
  }

  const ordered = [...new Set(months)].sort(
    (a, b) => isoDay(a) - isoDay(b)
  );
  let planned = 0;
  let committed = 0;
  let actual = 0;
  let scheduled = 0;
  return ordered.map((date) => {
    planned += plannedInc.get(date) ?? 0;
    committed += committedInc.get(date) ?? 0;
    actual += actualInc.get(date) ?? 0;
    scheduled += scheduledInc.get(date) ?? 0;
    return {
      date,
      planned: Math.round(planned * 100) / 100,
      committed: Math.round(committed * 100) / 100,
      actual: Math.round(actual * 100) / 100,
      ...(hasSchedule ? { scheduled: Math.round(scheduled * 100) / 100 } : {}),
    };
  });
}
