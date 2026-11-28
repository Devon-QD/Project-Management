import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { listCostCodes } from "@/modules/budget/store";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import { listTasks } from "@/modules/tasks/store";
import {
  convertPRToPO,
  createPO,
  createPR,
  getPOWithLines,
  getPRWithItems,
  listItemsForPR,
  listLinesForPO,
  listPoTaskLinks,
  listTaskIdsForPO,
  setPoTaskLinks,
} from "@/modules/procurement/store";

describe("procurement 3NF write model", () => {
  it("stores PO lines and task links as sibling rows, not nested write SoT", () => {
    ensureDemoSeed();
    const task = listTasks(DEMO_PROJECT_ID)[0];
    const supplier = listSuppliers()[0];
    const code = listCostCodes()[0];
    expect(task && supplier && code).toBeTruthy();
    const po = createPO({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      supplier_id: supplier!.id,
      currency: "TTD",
      fx_rate: 1,
      lines: [
        {
          description: "Rebar",
          qty: 1,
          unit_price: 100,
          cost_code_id: code!.id,
        },
      ],
      task_ids: [task!.id],
    });
    const lines = listLinesForPO(po.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.po_id).toBe(po.id);
    expect(lines[0]!.description).toBe("Rebar");
    const links = listPoTaskLinks(po.id);
    expect(links).toHaveLength(1);
    expect(links[0]!.task_id).toBe(task!.id);
    expect(listTaskIdsForPO(po.id)).toEqual([task!.id]);
    expect(getPOWithLines(po.id)?.task_ids).toEqual([task!.id]);
    expect(getPOWithLines(po.id)?.lines.map((l) => l.id)).toEqual(
      lines.map((l) => l.id)
    );

    setPoTaskLinks(po.id, []);
    expect(listPoTaskLinks(po.id)).toHaveLength(0);
    expect(listTaskIdsForPO(po.id)).toEqual([]);
    setPoTaskLinks(po.id, [task!.id]);
    expect(listPoTaskLinks(po.id)).toHaveLength(1);
  });

  it("copies PR items to independent PO lines", () => {
    ensureDemoSeed();
    const supplier = listSuppliers()[0]!;
    const code = listCostCodes()[0]!;
    const pr = createPR({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      title: "Steel package",
      requested_by: "00000000-0000-4000-8000-000000000101",
      items: [
        {
          id: "pr-item-1",
          description: "Beams",
          qty: 4,
          unit: "ea",
          cost_code_id: code.id,
          est_unit_price_base: 250,
        },
      ],
    });
    expect(listItemsForPR(pr.id)).toHaveLength(1);
    expect(getPRWithItems(pr.id)?.items[0]?.description).toBe("Beams");
    const po = convertPRToPO({
      pr_id: pr.id,
      supplier_id: supplier.id,
      currency: "TTD",
      fx_rate: 1,
    });
    const lines = listLinesForPO(po.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.id).not.toBe("pr-item-1");
    expect(lines[0]!.description).toBe("Beams");
    expect(listItemsForPR(pr.id)[0]!.id).toBe("pr-item-1");
    expect(getPRWithItems(pr.id)?.status).toBe("converted");
  });
});
