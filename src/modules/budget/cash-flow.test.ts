import { describe, expect, it } from "vitest";

import { projectCashFlow } from "@/modules/budget/cash-flow";
import { addCostEntry } from "@/modules/budget/cost-entries";
import { upsertBudgetLine, listCostCodes } from "@/modules/budget/store";
import { createProjectFromWizard } from "@/modules/projects/store";

const ORG = "org-1";

describe("cash-flow curve", () => {
  it("accumulates planned budget across project months and actuals by date", () => {
    const { project } = createProjectFromWizard({
      org_id: ORG,
      name: `Cash ${crypto.randomUUID().slice(0, 6)}`,
      start_date: "2026-01-01",
      end_date: "2026-03-31",
      creator: { id: "u1", name: "Pat" },
    });
    const code = listCostCodes()[0]!;
    upsertBudgetLine({
      org_id: ORG,
      project_id: project.id,
      cost_code_id: code.id,
      original_amount_base: 90_000,
    });
    addCostEntry({
      org_id: ORG,
      project_id: project.id,
      cost_code_id: code.id,
      amount_base: 1000,
      entry_date: "2026-01-20",
      description: "Open",
      po_id: null,
    });
    const curve = projectCashFlow(project.id, "2026-03-01");
    expect(curve.length).toBeGreaterThanOrEqual(3);
    const last = curve[curve.length - 1]!;
    expect(last.planned).toBeGreaterThan(0);
    expect(curve.some((p) => p.actual >= 1000)).toBe(true);
  });
});
