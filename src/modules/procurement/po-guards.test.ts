import { describe, expect, it } from "vitest";

import { addCostEntry } from "@/modules/budget/cost-entries";
import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { listCostCodes } from "@/modules/budget/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import {
  createPO,
  decideApproval,
  deletePO,
  listApprovals,
  listPOs,
  submitPOForApproval,
} from "@/modules/procurement/store";
import { poDeleteBlockReason } from "@/modules/procurement/po-guards";

function makePO() {
  const code = listCostCodes()[0]!;
  const supplier = listSuppliers()[0]!;
  return createPO({
    org_id: DEMO_ORG_ID,
    project_id: DEMO_PROJECT_ID,
    supplier_id: supplier.id,
    currency: "TTD",
    fx_rate: 1,
    lines: [
      {
        description: "Loose PO line",
        qty: 1,
        unit_price: 10,
        cost_code_id: code.id,
      },
    ],
    task_ids: [],
  });
}

describe("po delete guards", () => {
  it("allows delete of a draft PO and removes it", () => {
    ensureDemoSeed();
    const po = makePO();
    expect(poDeleteBlockReason(po.id)).toBeNull();
    expect(deletePO(po.id)?.id).toBe(po.id);
    expect(listPOs().some((p) => p.id === po.id)).toBe(false);
  });

  it("allows delete while approval is pending (not committed)", () => {
    ensureDemoSeed();
    const po = makePO();
    submitPOForApproval(po.id);
    expect(poDeleteBlockReason(po.id)).toBeNull();
    expect(deletePO(po.id)?.id).toBe(po.id);
  });

  it("blocks delete of a committed PO", () => {
    ensureDemoSeed();
    const po = makePO();
    submitPOForApproval(po.id);
    const approval = listApprovals().find((a) => a.entity_id === po.id);
    expect(approval).toBeTruthy();
    decideApproval({
      approvalId: approval!.id,
      decision: "approved",
      actor_id: "00000000-0000-4000-8000-000000000101",
    });
    const reason = poDeleteBlockReason(po.id);
    expect(reason).toMatch(/committed/i);
    expect(listPOs().some((p) => p.id === po.id)).toBe(true);
  });

  it("blocks when posted cost is on the PO", () => {
    ensureDemoSeed();
    const po = makePO();
    addCostEntry({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      cost_code_id: listCostCodes()[0]!.id,
      amount_base: 5,
      description: "Against draft PO",
      entry_date: "2026-01-05",
      po_id: po.id,
    });
    const reason = poDeleteBlockReason(po.id);
    expect(reason).toMatch(/posted cost/i);
    expect(listPOs().some((p) => p.id === po.id)).toBe(true);
  });
});
