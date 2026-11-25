import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";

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
};

const costCodes: CostCode[] = [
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
];

const budgetLines: BudgetLine[] = [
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
  },
];

export function listCostCodes() {
  return costCodes.filter((c) => true);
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
  return row;
}

export function listBudgetLines(projectId: string) {
  return budgetLines
    .filter((b) => b.project_id === projectId)
    .map((b) => ({
      ...b,
      cost_code: costCodes.find((c) => c.id === b.cost_code_id)!,
      variance_base: b.revised_amount_base - b.forecast_base,
      available_base: b.revised_amount_base - b.committed_base,
    }));
}

export function upsertBudgetLine(input: {
  org_id: string;
  project_id: string;
  cost_code_id: string;
  original_amount_base: number;
  revised_amount_base?: number;
}) {
  const existing = budgetLines.find(
    (b) =>
      b.project_id === input.project_id && b.cost_code_id === input.cost_code_id
  );
  if (existing) {
    existing.original_amount_base = input.original_amount_base;
    existing.revised_amount_base =
      input.revised_amount_base ?? input.original_amount_base;
    return existing;
  }
  const row: BudgetLine = {
    id: randomUUID(),
    org_id: input.org_id,
    project_id: input.project_id,
    cost_code_id: input.cost_code_id,
    original_amount_base: input.original_amount_base,
    revised_amount_base:
      input.revised_amount_base ?? input.original_amount_base,
    committed_base: 0,
    actual_base: 0,
    forecast_base: input.revised_amount_base ?? input.original_amount_base,
  };
  budgetLines.push(row);
  return row;
}

export function adjustCommitted(projectId: string, costCodeId: string, delta: number) {
  const line = budgetLines.find(
    (b) => b.project_id === projectId && b.cost_code_id === costCodeId
  );
  if (line) line.committed_base += delta;
  return line;
}

export function adjustActual(projectId: string, costCodeId: string, delta: number) {
  const line = budgetLines.find(
    (b) => b.project_id === projectId && b.cost_code_id === costCodeId
  );
  if (line) {
    line.actual_base += delta;
    line.forecast_base = Math.max(line.forecast_base, line.actual_base);
  }
  return line;
}

export function projectBudgetTotals(projectId: string) {
  const lines = listBudgetLines(projectId);
  return {
    original: lines.reduce((s, l) => s + l.original_amount_base, 0),
    revised: lines.reduce((s, l) => s + l.revised_amount_base, 0),
    committed: lines.reduce((s, l) => s + l.committed_base, 0),
    actual: lines.reduce((s, l) => s + l.actual_base, 0),
    forecast: lines.reduce((s, l) => s + l.forecast_base, 0),
  };
}

export function getCostCode(id: string) {
  return costCodes.find((c) => c.id === id) ?? null;
}

/** Apply approved change-order amount across revised budget (local stub). */
export function applyApprovedChangeOrder(projectId: string, amountBase: number) {
  const lines = budgetLines.filter((b) => b.project_id === projectId);
  if (lines.length === 0) return null;
  const line = lines[0]!;
  line.revised_amount_base += amountBase;
  line.forecast_base += amountBase;
  return line;
}
