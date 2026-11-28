import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID, ensureDemoSeed } from "@/lib/demo/seed";
import { listCostCodes } from "@/modules/budget/store";
import { lateDeliveryRecipientIds } from "@/modules/procurement/late-delivery";
import { listSuppliers } from "@/modules/procurement/suppliers/store";
import {
  createPO,
  listDeliveries,
  markDeliveryLate,
  sendPO,
} from "@/modules/procurement/store";
import { getTask, listTasks, updateTask } from "@/modules/tasks/store";

describe("lateDeliveryRecipientIds", () => {
  it("notifies project PMs and assignees, not every member", () => {
    expect(
      lateDeliveryRecipientIds({
        members: [
          { user_id: "pm-1", project_role: "pm" },
          { user_id: "site-1", project_role: "member" },
        ],
        users: [
          { id: "pm-1", role_name: "Project Manager" },
          { id: "site-1", role_name: "Site Staff" },
          { id: "assignee-1", role_name: "Site Staff" },
        ],
        assigneeIds: ["assignee-1", null],
      }).sort()
    ).toEqual(["assignee-1", "pm-1"]);
  });
});

describe("markDeliveryLate", () => {
  it("sets at-risk on linked open tasks and leaves dates and % unchanged", () => {
    ensureDemoSeed();
    const task = listTasks(DEMO_PROJECT_ID).find(
      (t) => t.status !== "done" && t.status !== "na"
    );
    const supplier = listSuppliers()[0];
    const code = listCostCodes()[0];
    expect(task && supplier && code).toBeTruthy();
    updateTask(task!.id, {
      start_date: "2026-11-02",
      end_date: "2026-11-20",
      progress: 40,
      status: "in_progress",
      priority: "medium",
      at_risk: false,
    });
    const before = getTask(task!.id)!;
    const po = createPO({
      org_id: DEMO_ORG_ID,
      project_id: DEMO_PROJECT_ID,
      supplier_id: supplier!.id,
      currency: "TTD",
      fx_rate: 1,
      expected_delivery: "2026-11-18",
      lines: [
        {
          description: "Rebar",
          qty: 1,
          unit_price: 10,
          cost_code_id: code!.id,
        },
      ],
      task_ids: [task!.id],
    });
    po.status = "approved";
    const sent = sendPO(po.id);
    expect(sent).toBeTruthy();
    const delivery = listDeliveries(DEMO_PROJECT_ID).find((d) => d.po_id === po.id);
    expect(delivery).toBeTruthy();
    const flagged = markDeliveryLate(delivery!.id);
    expect(flagged?.status).toBe("late");
    const after = getTask(task!.id)!;
    expect(after.at_risk).toBe(true);
    expect(after.status).toBe(before.status);
    expect(after.start_date).toBe(before.start_date);
    expect(after.end_date).toBe(before.end_date);
    expect(after.progress).toBe(before.progress);
    expect(after.priority).toBe("high");
  });
});
