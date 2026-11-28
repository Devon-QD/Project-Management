import { describe, expect, it } from "vitest";

import { addCostEntry } from "@/modules/budget/cost-entries";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { listCostCodes } from "@/modules/budget/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import {
  convertPRToPO,
  createPR,
  deletePR,
  listPRs,
  submitPOForApproval,
} from "@/modules/procurement/store";
import { prDeleteBlockReason } from "@/modules/procurement/pr-guards";

function makePR(title: string) {
  const code = listCostCodes()[0]!;
  return createPR({
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    title,
    requested_by: "00000000-0000-4000-8000-000000000101",
    items: [
      {
        id: "",
        description: "Loose line",
        qty: 1,
        unit: "ea",
        cost_code_id: code.id,
        est_unit_price_base: 10,
      },
    ],
  });
}

describe("pr delete guards", () => {
  it("allows delete of a loose PR and removes it", () => {
    ensureDemoSeed();
    const pr = makePR("Loose PR");
    expect(prDeleteBlockReason(pr.id)).toBeNull();
    expect(deletePR(pr.id)?.id).toBe(pr.id);
    expect(listPRs().some((p) => p.id === pr.id)).toBe(false);
  });

  it("blocks delete when converted to a PO", () => {
    ensureDemoSeed();
    const pr = makePR("Attached PR");
    const po = convertPRToPO({
      pr_id: pr.id,
      supplier_id: listSuppliers()[0]!.id,
      currency: "TTD",
      fx_rate: 1,
    });
    const reason = prDeleteBlockReason(pr.id);
    expect(reason).toMatch(/purchase order/i);
    expect(reason).toContain(po.number);
    expect(listPRs().some((p) => p.id === pr.id)).toBe(true);
  });

  it("blocks with approval in flight after submit", () => {
    ensureDemoSeed();
    const pr = makePR("Approving PR");
    const po = convertPRToPO({
      pr_id: pr.id,
      supplier_id: listSuppliers()[0]!.id,
      currency: "TTD",
      fx_rate: 1,
    });
    submitPOForApproval(po.id);
    const reason = prDeleteBlockReason(pr.id);
    expect(reason).toMatch(/approval in flight/i);
    expect(reason).toContain(po.number);
  });

  it("blocks when posted cost is on the converted PO", () => {
    ensureDemoSeed();
    const pr = makePR("Costed PR");
    const po = convertPRToPO({
      pr_id: pr.id,
      supplier_id: listSuppliers()[0]!.id,
      currency: "TTD",
      fx_rate: 1,
    });
    addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: listCostCodes()[0]!.id,
      amount_base: 5,
      description: "Against PR PO",
      entry_date: "2026-01-05",
      po_id: po.id,
    });
    const reason = prDeleteBlockReason(pr.id);
    expect(reason).toMatch(/posted cost/i);
    expect(reason).toContain(po.number);
  });
});
