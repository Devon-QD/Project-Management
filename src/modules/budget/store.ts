import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { persistentArray, touch } from "@/lib/persistence/state";

export type CostCode = {
  id: string;
  org_id: string;
  code: string;
  name: string;
  category: string;
};

export type BudgetLine = {
  id: string;
  org_id: string;
  project_id: string;
  cost_code_id: string;
  original_amount_base: number;
  revised_amount_base: number;
  committed_base: number;
  actual_base: number;
  forecast_base: number;
  updated_at?: string | null;
};

const costCodes: CostCode[] = persistentArray<CostCode>("cost_codes", () => [
  {
    id: "00000000-0000-4000-8000-000000000601",
    org_id: DEMO_ORG_ID,
    code: "01-100",
    name: "General conditions",
    category: "indirect",
  },
  {
    id: "00000000-0000-4000-8000-000000000602",
    org_id: DEMO_ORG_ID,
    code: "03-200",
    name: "Concrete",
    category: "materials",
  },
  {
    id: "00000000-0000-4000-8000-000000000603",
    org_id: DEMO_ORG_ID,
    code: "05-100",
    name: "Structural steel",
    category: "materials",
  },
  {
    id: "00000000-0000-4000-8000-000000000604",
    org_id: DEMO_ORG_ID,
    code: "26-000",
    name: "Electrical",
    category: "trade",
  },
]);

/**
 * Demo committed/actual figures are opening balances: `ensureBudgetLedger`
 * (budget/ledger.ts) converts them once into an approved opening PO and an
 * opening cost entry, after which both columns are caches of the ledger.
 */
const budgetLines: BudgetLine[] = persistentArray<BudgetLine>("budget_lines", () => [
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    cost_code_id: costCodes[0]!.id,
    original_amount_base: 150_000,
    revised_amount_base: 150_000,
    committed_base: 40_000,
    actual_base: 22_000,
    forecast_base: 155_000,
    updated_at: "2026-01-01T00:00:00.000Z",
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    cost_code_id: costCodes[2]!.id,
    original_amount_base: 420_000,
    revised_amount_base: 440_000,
    committed_base: 200_000,
    actual_base: 95_000,
    forecast_base: 450_000,
    updated_at: "2026-01-01T00:00:00.000Z",
  },
  {
    id: randomUUID(),
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    cost_code_id: costCodes[1]!.id,
    original_amount_base: 180_000,
    revised_amount_base: 180_000,
    committed_base: 60_000,
    actual_base: 30_000,
    forecast_base: 175_000,
    updated_at: "2026-01-01T00:00:00.000Z",
  },
]);

export function listCostCodes() {
  return costCodes.slice();
}

export function createCostCode(input: {
  org_id: string;
  code: string;
  name: string;
  category?: string;
}) {
  const row: CostCode = {
    id: randomUUID(),
    org_id: input.org_id,
    code: input.code,
    name: input.name,
    category: input.category ?? "general",
  };
  costCodes.push(row);
  touch("cost_codes");
  return row;
}

export const COST_CODE_REQUIRED = "Cost code is required.";

export function requireCostCode(id: string | null | undefined) {
  const code = id ? getCostCode(id) : null;
  if (!code) throw new Error(COST_CODE_REQUIRED);
  return code;
}

export function upsertBudgetLine(input: {
  org_id: string;
  project_id: string;
  cost_code_id: string;
  original_amount_base: number;
}) {
  requireCostCode(input.cost_code_id);
  const existing = budgetLines.find(
    (b) =>
      b.project_id === input.project_id && b.cost_code_id === input.cost_code_id
  );
  if (existing) {
    // Keep approved change-order revisions when the original is edited.
    // Committed/actual stay on POs and cost entries — do not touch those caches.
    // Revised is owned by Control COs; callers cannot pass a new revised here.
    const coDelta = existing.revised_amount_base - existing.original_amount_base;
    existing.original_amount_base = input.original_amount_base;
    existing.revised_amount_base = input.original_amount_base + coDelta;
    existing.updated_at = new Date().toISOString();
    touch("budget_lines");
    return existing;
  }
  const row: BudgetLine = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    cost_code_id: input.cost_code_id,
    original_amount_base: input.original_amount_base,
    revised_amount_base: input.original_amount_base,
    committed_base: 0,
    actual_base: 0,
    forecast_base: input.original_amount_base,
    updated_at: new Date().toISOString(),
  };
  budgetLines.push(row);
  touch("budget_lines");
  return row;
}

export function adjustCommitted(projectId: string, costCodeId: string, delta: number) {
  const line = budgetLines.find(
    (b) => b.project_id === projectId && b.cost_code_id === costCodeId
  );
  if (line) line.committed_base += delta;
  touch("budget_lines");
  return line;
}

export function adjustActual(projectId: string, costCodeId: string, delta: number) {
  const line = budgetLines.find(
    (b) => b.project_id === projectId && b.cost_code_id === costCodeId
  );
  if (line) line.actual_base += delta;
  touch("budget_lines");
  return line;
}

export function getCostCode(id: string) {
  return costCodes.find((c) => c.id === id) ?? null;
}

/** Stamp the budget-line forecast cache; committed/actual are left alone. */
export function setBudgetLineForecast(
  projectId: string,
  costCodeId: string,
  forecastBase: number
) {
  const line = budgetLines.find(
    (b) => b.project_id === projectId && b.cost_code_id === costCodeId
  );
  if (line) {
    line.forecast_base = forecastBase;
    line.updated_at = new Date().toISOString();
    touch("budget_lines");
  }
  return line ?? null;
}

/**
 * Revise the budget line for an approved change order's cost code, creating a
 * zero-original line when the code is new to the project. Returns null when
 * the CO has no cost code (surfaced as a ledger warning instead).
 */
export function applyApprovedChangeOrder(
  projectId: string,
  costCodeId: string | null,
  amountBase: number
) {
  if (!costCodeId) return null;
  let line = budgetLines.find(
    (b) => b.project_id === projectId && b.cost_code_id === costCodeId
  );
  if (!line) {
    const project = budgetLines.find((b) => b.project_id === projectId);
    line = upsertBudgetLine({
      org_id: project?.org_id ?? DEMO_ORG_ID,
      project_id: projectId,
      cost_code_id: costCodeId,
      original_amount_base: 0,
    });
  }
  line.revised_amount_base += amountBase;
  touch("budget_lines");
  return line;
}

/** Raw rows (mutable) for the ledger; prefer `projectLedger` for display. */
export function budgetLineRows(projectId?: string) {
  return budgetLines.filter((b) => (projectId ? b.project_id === projectId : true));
}

export function getBudgetLine(id: string) {
  return budgetLines.find((b) => b.id === id) ?? null;
}

/** Hard-delete an unattached budget line. Callers must check the block reason. */
export function deleteBudgetLine(id: string) {
  const i = budgetLines.findIndex((b) => b.id === id);
  if (i < 0) return null;
  const row = budgetLines[i]!;
  budgetLines.splice(i, 1);
  touch("budget_lines");
  dismissLinkedNotices({ entityType: "budget_line", entityId: id });
  return row;
}
