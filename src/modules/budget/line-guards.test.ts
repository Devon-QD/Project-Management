import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import {
  addCostEntry,
  deleteCostEntry,
  listCostEntries,
} from "@/modules/budget/cost-entries";
import {
  budgetLineDeleteBlock,
  costEntryDeleteBlock,
} from "@/modules/budget/line-guards";
import {
  createCostCode,
  deleteBudgetLine,
  getBudgetLine,
  upsertBudgetLine,
} from "@/modules/budget/store";
import { createPO } from "@/modules/procurement/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";

describe("budget and cost line delete guards", () => {
  it("allows delete of an empty user-created budget line", () => {
    ensureDemoSeed();
    const code = createCostCode({
      org_id: DEMO_ORG_ID,
      code: "77-LOOSE",
      name: "Loose line",
    });
    const line = upsertBudgetLine({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      original_amount_base: 100,
    });
    expect(budgetLineDeleteBlock(line.project_id, line.cost_code_id, line)).toBeNull();
    expect(deleteBudgetLine(line.id)?.id).toBe(line.id);
    expect(getBudgetLine(line.id)).toBeNull();
  });

  it("blocks a budget line with posted cost", () => {
    ensureDemoSeed();
    const code = createCostCode({
      org_id: DEMO_ORG_ID,
      code: "77-COST",
      name: "Costed line",
    });
    const line = upsertBudgetLine({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      original_amount_base: 100,
    });
    addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      amount_base: 25,
      description: "Posted against line",
      entry_date: "2026-01-06",
      po_id: null,
    });
    expect(budgetLineDeleteBlock(line.project_id, line.cost_code_id, line)).toMatch(
      /posted cost/i
    );
  });

  it("allows delete of a user-posted cost entry and reverses actual", () => {
    ensureDemoSeed();
    const code = createCostCode({
      org_id: DEMO_ORG_ID,
      code: "77-ENTRY",
      name: "Entry",
    });
    const entry = addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      amount_base: 40,
      description: "Loose cost",
      entry_date: "2026-01-07",
      po_id: null,
    });
    expect(costEntryDeleteBlock(entry)).toBeNull();
    expect(deleteCostEntry(entry.id)?.id).toBe(entry.id);
    expect(listCostEntries(DEMO_PROJECT_ID).some((e) => e.id === entry.id)).toBe(
      false
    );
  });

  it("blocks cost tied to a PO and opening actuals", () => {
    ensureDemoSeed();
    const code = createCostCode({
      org_id: DEMO_ORG_ID,
      code: "77-PO",
      name: "PO cost",
    });
    const po = createPO({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      supplier_id: listSuppliers()[0]!.id,
      currency: "TTD",
      fx_rate: 1,
      lines: [
        {
          description: "Tied",
          qty: 1,
          unit_price: 10,
          cost_code_id: code.id,
        },
      ],
      task_ids: [],
    });
    const tied = addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      amount_base: 10,
      description: "Against PO",
      entry_date: "2026-01-08",
      po_id: po.id,
    });
    expect(costEntryDeleteBlock(tied)).toMatch(/purchase order/i);
    const opening = addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      amount_base: 1,
      description: "Opening actual brought forward (pre-ledger balance)",
      entry_date: "2026-01-01",
      po_id: null,
    });
    expect(costEntryDeleteBlock(opening)).toMatch(/opening actual/i);
  });
});
