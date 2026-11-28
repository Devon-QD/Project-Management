import {
  budgetLineRows,
  listCostCodes,
  type BudgetLine,
} from "@/modules/budget/store";
import {
  addCostEntry,
  listCostEntries,
  listForecasts,
} from "@/modules/budget/cost-entries";
import { listChangeOrders } from "@/modules/field-control/store";
import { createPO, listPOs, type PurchaseOrder } from "@/modules/procurement/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import { getProject } from "@/modules/projects/store";
import { isSeeded, markSeeded } from "@/lib/persistence/state";
import { formatMoney } from "@/lib/format";

/**
 * Budget ledger: committed and actual are derived from purchase orders and
 * cost entries (the source of truth). `budget_lines.committed_base` /
 * `actual_base` are caches kept equal to these values by
 * `reconcileBudgetCaches`.
 */

export const COMMITTED_PO_STATUSES: PurchaseOrder["status"][] = [
  "approved",
  "sent",
  "partially_received",
  "received",
];

export type LedgerLine = {
  id: string;
  cost_code_id: string;
  code: string;
  name: string;
  original: number;
  revised: number;
  committed: number;
  actual: number;
  forecast: number;
  available: number;
  /** No budget line exists for this code; amounts come only from POs/costs. */
  unbudgeted: boolean;
  updated_at?: string | null;
};

export type BudgetWarning = {
  kind:
    | "unmatched_po_line"
    | "unmatched_cost_entry"
    | "co_without_cost_code"
    | "over_budget"
    | "over_committed";
  severity: "warning" | "info";
  message: string;
  amount_base: number;
};

export type ProjectLedger = {
  lines: LedgerLine[];
  totals: {
    original: number;
    revised: number;
    committed: number;
    actual: number;
    forecast: number;
  };
  warnings: BudgetWarning[];
};

function codeLabel(costCodeId: string) {
  const c = listCostCodes().find((x) => x.id === costCodeId);
  return c ? `${c.code} ${c.name}` : costCodeId.slice(0, 8);
}

function committedByCode(projectId: string) {
  const out = new Map<string, number>();
  for (const po of listPOs({ project_id: projectId })) {
    if (!COMMITTED_PO_STATUSES.includes(po.status)) continue;
    for (const l of po.lines) {
      out.set(l.cost_code_id, (out.get(l.cost_code_id) ?? 0) + l.amount_base);
    }
  }
  return out;
}

function actualByCode(projectId: string) {
  const out = new Map<string, number>();
  for (const e of listCostEntries(projectId)) {
    out.set(e.cost_code_id, (out.get(e.cost_code_id) ?? 0) + e.amount_base);
  }
  return out;
}

export function projectLedger(projectId: string): ProjectLedger {
  const rows = budgetLineRows(projectId);
  const codes = listCostCodes();
  const committed = committedByCode(projectId);
  const actual = actualByCode(projectId);
  const forecasts = new Map(
    listForecasts(projectId).map((f) => [f.cost_code_id, f.forecast_base])
  );
  const warnings: BudgetWarning[] = [];
  const budgeted = new Set(rows.map((r) => r.cost_code_id));

  const lines: LedgerLine[] = rows.map((r) => {
    const code = codes.find((c) => c.id === r.cost_code_id);
    const c = committed.get(r.cost_code_id) ?? 0;
    const a = actual.get(r.cost_code_id) ?? 0;
    const forecast = Math.max(forecasts.get(r.cost_code_id) ?? r.forecast_base, a);
    return {
      id: r.id,
      cost_code_id: r.cost_code_id,
      code: code?.code ?? "—",
      name: code?.name ?? "Unknown cost code",
      original: r.original_amount_base,
      revised: r.revised_amount_base,
      committed: c,
      actual: a,
      forecast,
      available: r.revised_amount_base - c,
      unbudgeted: false,
      updated_at: r.updated_at ?? null,
    };
  });

  const unmatched = new Set(
    [...committed.keys(), ...actual.keys()].filter((id) => !budgeted.has(id))
  );
  for (const id of unmatched) {
    const code = codes.find((c) => c.id === id);
    const c = committed.get(id) ?? 0;
    const a = actual.get(id) ?? 0;
    lines.push({
      id: `unbudgeted:${id}`,
      cost_code_id: id,
      code: code?.code ?? "—",
      name: code?.name ?? "Unknown cost code",
      original: 0,
      revised: 0,
      committed: c,
      actual: a,
      forecast: a,
      available: -c,
      unbudgeted: true,
    });
    if (c > 0)
      warnings.push({
        kind: "unmatched_po_line",
        severity: "warning",
        message: `${formatMoney(c)} committed on POs coded to ${codeLabel(id)}, which has no budget line.`,
        amount_base: c,
      });
    if (a > 0)
      warnings.push({
        kind: "unmatched_cost_entry",
        severity: "warning",
        message: `${formatMoney(a)} of cost entries coded to ${codeLabel(id)}, which has no budget line.`,
        amount_base: a,
      });
  }

  for (const co of listChangeOrders(projectId)) {
    if (co.cost_code_id) continue;
    if (co.status === "approved" || co.status === "executed") {
      warnings.push({
        kind: "co_without_cost_code",
        severity: "warning",
        message: `${co.number} (${formatMoney(co.amount_base)}) was approved without a cost code, so no budget line was revised.`,
        amount_base: co.amount_base,
      });
    } else if (co.status === "pending" || co.status === "draft") {
      warnings.push({
        kind: "co_without_cost_code",
        severity: "info",
        message: `${co.number} (${formatMoney(co.amount_base)}) has no cost code yet; assign one before approval so the budget is revised.`,
        amount_base: co.amount_base,
      });
    }
  }

  for (const l of lines) {
    if (l.unbudgeted) continue;
    if (l.forecast > l.revised)
      warnings.push({
        kind: "over_budget",
        severity: "warning",
        message: `${l.code} ${l.name}: forecast ${formatMoney(l.forecast)} exceeds revised budget ${formatMoney(l.revised)}.`,
        amount_base: l.forecast - l.revised,
      });
    if (l.committed > l.revised)
      warnings.push({
        kind: "over_committed",
        severity: "warning",
        message: `${l.code} ${l.name}: committed ${formatMoney(l.committed)} exceeds revised budget ${formatMoney(l.revised)}.`,
        amount_base: l.committed - l.revised,
      });
  }

  const sum = (k: keyof Pick<LedgerLine, "original" | "revised" | "committed" | "actual" | "forecast">) =>
    lines.reduce((s, l) => s + l[k], 0);
  return {
    lines,
    totals: {
      original: sum("original"),
      revised: sum("revised"),
      committed: sum("committed"),
      actual: sum("actual"),
      forecast: sum("forecast"),
    },
    warnings,
  };
}

export type CostTrendPoint = { date: string; actual: number; committed: number };

/** Cumulative actual (cost entries) and committed (approved POs) by date. */
export function costTrend(projectId: string): CostTrendPoint[] {
  const events: { date: string; actual: number; committed: number }[] = [];
  for (const e of listCostEntries(projectId)) {
    events.push({ date: e.entry_date.slice(0, 10), actual: e.amount_base, committed: 0 });
  }
  for (const po of listPOs({ project_id: projectId })) {
    if (!COMMITTED_PO_STATUSES.includes(po.status)) continue;
    const date = (po.approved_at ?? po.created_at).slice(0, 10);
    events.push({ date, actual: 0, committed: po.total_base });
  }
  events.sort((a, b) => a.date.localeCompare(b.date));
  const out: CostTrendPoint[] = [];
  let a = 0;
  let c = 0;
  for (const ev of events) {
    a += ev.actual;
    c += ev.committed;
    const last = out[out.length - 1];
    if (last && last.date === ev.date) {
      last.actual = a;
      last.committed = c;
    } else out.push({ date: ev.date, actual: a, committed: c });
  }
  return out;
}

/** Keep the cached columns equal to the derived ledger (writes only on change). */
export function reconcileBudgetCaches(projectId?: string) {
  const rows = budgetLineRows(projectId);
  const projects = new Set(rows.map((r) => r.project_id));
  for (const pid of projects) {
    const committed = committedByCode(pid);
    const actual = actualByCode(pid);
    for (const r of rows.filter((x) => x.project_id === pid)) {
      const c = committed.get(r.cost_code_id) ?? 0;
      const a = actual.get(r.cost_code_id) ?? 0;
      if (r.committed_base !== c) r.committed_base = c;
      if (r.actual_base !== a) r.actual_base = a;
      if (r.forecast_base < a) r.forecast_base = a;
    }
  }
}

const LEDGER_FLAG = "budget-ledger-v1";

/**
 * One-time migration: budget lines used to carry free-standing committed /
 * actual figures (the demo seed). Any amount not backed by a PO or cost entry
 * becomes an explicit "opening balance" PO / cost entry so the figures stay
 * but are now derived from real rows.
 */
export function ensureBudgetLedger() {
  if (!isSeeded(LEDGER_FLAG)) {
    const supplier = listSuppliers()[0];
    const rows: BudgetLine[] = budgetLineRows();
    // Without a supplier no opening PO can be raised; leave the cached
    // figures untouched and retry on the next boot rather than lose them.
    if (!supplier && rows.some((r) => r.committed_base > 0.005)) return;
    for (const r of rows) {
      const committed = committedByCode(r.project_id).get(r.cost_code_id) ?? 0;
      const actual = actualByCode(r.project_id).get(r.cost_code_id) ?? 0;
      const openCommitted = r.committed_base - committed;
      const openActual = r.actual_base - actual;
      const now = new Date().toISOString();
      if (openCommitted > 0.005 && supplier) {
        const po = createPO({
          org_id: r.org_id,
          project_id: r.project_id,
          supplier_id: supplier.id,
          currency: "TTD",
          fx_rate: 1,
          lines: [
            {
              description: "Opening commitment brought forward (pre-ledger balance)",
              qty: 1,
              unit_price: openCommitted,
              cost_code_id: r.cost_code_id,
            },
          ],
          task_ids: [],
          expected_delivery: null,
        });
        po.status = "approved";
        po.submitted_at = now;
        po.approved_at = now;
      }
      if (openActual > 0.005) {
        addCostEntry({
          org_id: r.org_id,
          project_id: r.project_id,
          cost_code_id: r.cost_code_id,
          amount_base: openActual,
          description: "Opening actual brought forward (pre-ledger balance)",
          entry_date:
            getProject(r.project_id)?.start_date ?? now.slice(0, 10),
          po_id: null,
        });
      }
    }
    markSeeded(LEDGER_FLAG);
  }
  reconcileBudgetCaches();
}
