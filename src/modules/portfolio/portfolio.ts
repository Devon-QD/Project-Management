import { projectKpis } from "@/lib/dashboard/kpis";
import { baselineDatesFor } from "@/modules/schedule/baselines";
import type { SessionPayload } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/check";
import { filterVisibleProjects } from "@/lib/permissions/project-acl";
import { tzDateIso } from "@/lib/schedule/progress";
import { projectLedger } from "@/modules/budget/ledger";
import { contractExposure } from "@/modules/contracts/exposure";
import { listChangeOrders } from "@/modules/field-control/store";
import { listApprovals, listDeliveries, listPOs } from "@/modules/procurement/store";
import { isActivePortfolioProject } from "@/modules/projects/complete";
import { listProjects } from "@/modules/projects/store";
import { groupTasksByProject, listAllTasks } from "@/modules/tasks/store";

export type PortfolioRow = {
  id: string;
  code: string;
  name: string;
  health: "green" | "amber" | "red" | "na";
  reason: string | null;
  pct: number;
  overdue: number;
  /** null = this person may not see this project's money. */
  cost: { budget: number; committed: number; actual: number; forecast: number } | null;
  /** Likely value of open claims; null when not allowed or no contract. */
  claims: number | null;
  approvals: { count: number; value: number };
  changes: { count: number; value: number };
  lateDeliveries: number;
};

const OPEN_APPROVAL = new Set(["pending", "escalated"]);
const RANK = { red: 0, amber: 1, green: 2, na: 3 } as const;

/** Every active project this person can open, worst first. */
export function portfolioRows(session: SessionPayload, today = tzDateIso(new Date())): PortfolioRow[] {
  const projects = filterVisibleProjects(
    session,
    listProjects().filter((p) => p.org_id === session.org_id)
  ).filter(isActivePortfolioProject);
  const tasks = groupTasksByProject(listAllTasks());
  const projectOfPo = new Map(listPOs().map((po) => [po.id, po.project_id]));
  const approvals = listApprovals().filter((a) => OPEN_APPROVAL.has(a.status));
  const deliveries = listDeliveries();
  const can = (key: string, projectId: string) => hasPermission(session, key, { projectId });

  return projects
    .map((p): PortfolioRow => {
      const own = tasks.get(p.id) ?? [];
      const kpis = projectKpis(own, baselineDatesFor(own), today);
      const money = can("budget.view", p.id);
      const totals = money ? projectLedger(p.id).totals : null;
      const exposure = can("claims.view", p.id) ? contractExposure(p.id) : null;
      const waiting = can("procurement.view", p.id)
        ? approvals.filter((a) => projectOfPo.get(a.entity_id) === p.id)
        : [];
      const changes = money
        ? listChangeOrders(p.id).filter((c) => c.status === "pending")
        : [];
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        health: kpis.health,
        reason: kpis.health === "green" || kpis.health === "na" ? null : (kpis.healthReasons[0] ?? null),
        pct: Math.round(kpis.pctComplete),
        overdue: kpis.overdueCount,
        cost: totals
          ? {
              budget: totals.revised,
              committed: totals.committed,
              actual: totals.actual,
              forecast: totals.forecast,
            }
          : null,
        claims: exposure?.hasContract ? exposure.claimsLikely : null,
        approvals: { count: waiting.length, value: waiting.reduce((s, a) => s + a.amount_base, 0) },
        changes: { count: changes.length, value: changes.reduce((s, c) => s + c.amount_base, 0) },
        lateDeliveries: can("procurement.view", p.id)
          ? deliveries.filter(
              (d) =>
                d.project_id === p.id &&
                (d.status === "late" || (d.status === "scheduled" && d.expected_date < today))
            ).length
          : 0,
      };
    })
    .sort((a, b) => RANK[a.health] - RANK[b.health] || a.code.localeCompare(b.code));
}

export function portfolioTotals(rows: PortfolioRow[]) {
  const costed = rows.filter((r) => r.cost && r.cost.budget > 0);
  const sum = (pick: (r: PortfolioRow) => number) => rows.reduce((s, r) => s + pick(r), 0);
  const budget = costed.reduce((s, r) => s + r.cost!.budget, 0);
  const forecast = costed.reduce((s, r) => s + r.cost!.forecast, 0);
  return {
    projects: rows.length,
    inTrouble: rows.filter((r) => r.health === "red" || r.health === "amber").length,
    budget,
    forecast,
    /** Projects whose forecast is above their budget. */
    overBudget: costed.filter((r) => r.cost!.forecast > r.cost!.budget).length,
    claims: sum((r) => r.claims ?? 0),
    decisions: sum((r) => r.approvals.count + r.changes.count),
    decisionValue: sum((r) => r.approvals.value + r.changes.value),
    lateDeliveries: sum((r) => r.lateDeliveries),
  };
}
