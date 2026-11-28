import { describe, expect, it } from "vitest";

import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { addCostEntry, listForecasts, setForecast } from "@/modules/budget/cost-entries";
import { ensureBudgetLedger, projectLedger } from "@/modules/budget/ledger";
import {
  applyApprovedChangeOrder,
  budgetLineRows,
  createCostCode,
  setBudgetLineForecast,
  upsertBudgetLine,
} from "@/modules/budget/store";
import { createChangeOrder } from "@/modules/field-control/store";
import { createPO, listPOs } from "@/modules/procurement/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";

describe("budget ledger", () => {
  it("keeps seeded committed/actual but derives them from POs and cost entries", () => {
    ensureDemoSeed();
    const cached = budgetLineRows(DEMO_PROJECT_ID).reduce(
      (s, r) => ({ c: s.c + r.committed_base, a: s.a + r.actual_base }),
      { c: 0, a: 0 }
    );
    ensureBudgetLedger();
    const { totals } = projectLedger(DEMO_PROJECT_ID);
    expect(totals.committed).toBe(cached.c);
    expect(totals.actual).toBe(cached.a);
    expect(
      listPOs({ project_id: DEMO_PROJECT_ID }).some((p) =>
        p.lines.some((l) => l.description.startsWith("Opening commitment"))
      )
    ).toBe(true);
    // Idempotent: a second run adds nothing.
    ensureBudgetLedger();
    expect(projectLedger(DEMO_PROJECT_ID).totals.committed).toBe(cached.c);
  });

  it("warns about POs and costs coded to a code with no budget line", () => {
    ensureDemoSeed();
    ensureBudgetLedger();
    const code = createCostCode({ org_id: DEMO_ORG_ID, code: "99-TEST", name: "Unbudgeted test" });
    const po = createPO({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      supplier_id: listSuppliers()[0]!.id,
      currency: "TTD",
      fx_rate: 1,
      lines: [{ description: "x", qty: 1, unit_price: 1_000, cost_code_id: code.id }],
      task_ids: [],
    });
    po.status = "approved";
    addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      amount_base: 250,
      description: "x",
      entry_date: "2026-01-05",
      po_id: null,
    });
    const ledger = projectLedger(DEMO_PROJECT_ID);
    const line = ledger.lines.find((l) => l.cost_code_id === code.id)!;
    expect(line.unbudgeted).toBe(true);
    expect(line.committed).toBe(1_000);
    expect(line.actual).toBe(250);
    const kinds = ledger.warnings.map((w) => w.kind);
    expect(kinds).toContain("unmatched_po_line");
    expect(kinds).toContain("unmatched_cost_entry");
  });

  it("revises the coded line for an approved CO and flags uncoded COs", () => {
    ensureDemoSeed();
    const code = createCostCode({ org_id: DEMO_ORG_ID, code: "98-CO", name: "CO test" });
    applyApprovedChangeOrder(DEMO_PROJECT_ID, code.id, 5_000);
    const line = projectLedger(DEMO_PROJECT_ID).lines.find((l) => l.cost_code_id === code.id)!;
    expect(line.revised).toBe(5_000);
    expect(line.unbudgeted).toBe(false);

    expect(applyApprovedChangeOrder(DEMO_PROJECT_ID, null, 1_000)).toBeNull();
    const co = createChangeOrder({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      title: "Uncoded",
      amount_base: 1_000,
    });
    const w = projectLedger(DEMO_PROJECT_ID).warnings.find((x) => x.message.startsWith(co.number));
    expect(w?.kind).toBe("co_without_cost_code");
  });

  it("lets the budget line own original without drifting committed or actual", () => {
    ensureDemoSeed();
    ensureBudgetLedger();
    const before = projectLedger(DEMO_PROJECT_ID).lines.find((l) => l.code === "01-100")!;
    expect(before).toBeTruthy();
    upsertBudgetLine({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: before.cost_code_id,
      original_amount_base: 161_000,
    });
    const after = projectLedger(DEMO_PROJECT_ID).lines.find((l) => l.code === "01-100")!;
    expect(after.original).toBe(161_000);
    expect(after.revised - after.original).toBe(before.revised - before.original);
    expect(after.committed).toBe(before.committed);
    expect(after.actual).toBe(before.actual);
  });

  it("requires a cost code on budget lines, PO lines, and cost entries", () => {
    ensureDemoSeed();
    expect(() =>
      upsertBudgetLine({
        org_id: DEMO_ORG_ID,
        project_id: DEMO_PROJECT_ID,
        cost_code_id: "",
        original_amount_base: 1,
      })
    ).toThrow(/cost code/i);
    expect(() =>
      createPO({
        org_id: DEMO_ORG_ID,
        project_id: DEMO_PROJECT_ID,
        supplier_id: listSuppliers()[0]!.id,
        currency: "TTD",
        fx_rate: 1,
        lines: [{ description: "x", qty: 1, unit_price: 1, cost_code_id: "" }],
        task_ids: [],
      })
    ).toThrow(/cost code/i);
    expect(() =>
      addCostEntry({
        org_id: DEMO_ORG_ID,
        project_id: DEMO_PROJECT_ID,
        cost_code_id: "",
        amount_base: 1,
        description: "x",
        entry_date: "2026-01-01",
        po_id: null,
      })
    ).toThrow(/cost code/i);
  });

  it("does not let an approved CO overwrite the line forecast", () => {
    ensureDemoSeed();
    ensureBudgetLedger();
    const code = createCostCode({
      org_id: DEMO_ORG_ID,
      code: "97-FCST",
      name: "Forecast lock",
    });
    upsertBudgetLine({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      original_amount_base: 10_000,
    });
    setForecast({
      project_id: DEMO_PROJECT_ID,
      cost_code_id: code.id,
      forecast_base: 10_000,
    });
    setBudgetLineForecast(DEMO_PROJECT_ID, code.id, 10_000);
    applyApprovedChangeOrder(DEMO_PROJECT_ID, code.id, 2_000);
    const line = projectLedger(DEMO_PROJECT_ID).lines.find(
      (l) => l.cost_code_id === code.id
    )!;
    expect(line.original).toBe(10_000);
    expect(line.revised).toBe(12_000);
    expect(line.forecast).toBe(10_000);
  });

  it("uses setForecast as the displayed forecast (max with actual)", () => {
    ensureDemoSeed();
    ensureBudgetLedger();
    const line = projectLedger(DEMO_PROJECT_ID).lines.find((l) => l.code === "01-100")!;
    const forecastBase = Math.max(line.actual, 199_000);
    setForecast({
      project_id: DEMO_PROJECT_ID,
      cost_code_id: line.cost_code_id,
      forecast_base: forecastBase,
    });
    setBudgetLineForecast(DEMO_PROJECT_ID, line.cost_code_id, forecastBase);
    const after = projectLedger(DEMO_PROJECT_ID).lines.find((l) => l.code === "01-100")!;
    expect(after.forecast).toBe(forecastBase);
    expect(after.committed).toBe(line.committed);
    expect(after.actual).toBe(line.actual);
    expect(
      listForecasts(DEMO_PROJECT_ID).some(
        (f) => f.cost_code_id === line.cost_code_id && f.forecast_base === forecastBase
      )
    ).toBe(true);
  });
});
