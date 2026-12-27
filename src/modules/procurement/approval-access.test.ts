import { randomUUID } from "node:crypto";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { ROLE_IDS } from "@/lib/permissions";

const { who } = vi.hoisted(() => ({
  who: { session: {} as Record<string, unknown> },
}));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/modules/auth/actions", () => ({ requireSession: async () => who.session }));
vi.mock("@/lib/audit/log", () => ({ logAudit: async () => undefined }));
vi.mock("@/lib/events/emit", () => ({ emitEvent: async () => undefined }));

import { budgetLineRows, listCostCodes, upsertBudgetLine } from "@/modules/budget/store";
import {
  answerRfiAction,
  decideChangeOrderAction,
} from "@/modules/field-control/actions";
import { createChangeOrder, createRfi } from "@/modules/field-control/store";
import {
  decideApprovalAction,
  submitPOAction,
} from "@/modules/procurement/actions";
import { createPO, listApprovals } from "@/modules/procurement/store";
import { _seedProject, type Project } from "@/modules/projects/store";

const ORG = "00000000-0000-4000-8000-000000000001";

function signIn(sub: string, role: "Admin" | "Project Manager") {
  who.session = {
    sub,
    email: `${sub}@example.test`,
    full_name: sub,
    org_id: ORG,
    role_name: role,
    role_id: ROLE_IDS[role],
    status: "active",
  };
}

let projectId = "";
const code = () => listCostCodes()[0]!.id;

beforeEach(() => {
  projectId = randomUUID();
  _seedProject(
    {
      id: projectId,
      org_id: ORG,
      name: "Access test",
      code: `ACC-${projectId.slice(0, 5)}`,
      description: "",
      status: "active",
      custom_fields: {},
      created_by: "x",
      version: 1,
      deleted_at: null,
    } as unknown as Project,
    [
      {
        id: randomUUID(),
        project_id: projectId,
        user_id: "pm-in",
        user_name: "PM",
        project_role: "pm",
      },
    ]
  );
  upsertBudgetLine({
    org_id: ORG,
    project_id: projectId,
    cost_code_id: code(),
    original_amount_base: 0,
  });
});

const change = (amount: number) =>
  createChangeOrder({
    org_id: ORG,
    project_id: projectId,
    title: "Extra drainage",
    amount_base: amount,
    schedule_impact_days: 0,
    cost_code_id: code(),
  } as Parameters<typeof createChangeOrder>[0]);

const approved = () =>
  budgetLineRows(projectId).reduce((sum, l) => sum + l.revised_amount_base, 0);

describe("who can decide what", () => {
  it("refuses a change order above the person's limit", async () => {
    signIn("pm-in", "Project Manager");
    const res = await decideChangeOrderAction(change(60_000).id, "approved");
    expect(res.ok).toBe(false);
    expect(approved()).toBe(0);
  });

  it("adds a change order to the budget once, however often it is approved", async () => {
    signIn("pm-in", "Project Manager");
    const row = change(10_000);
    expect((await decideChangeOrderAction(row.id, "approved")).ok).toBe(true);
    expect((await decideChangeOrderAction(row.id, "approved")).ok).toBe(false);
    expect((await decideChangeOrderAction(row.id, "rejected")).ok).toBe(false);
    expect(approved()).toBe(10_000);
  });

  it("keeps people out of records on projects they are not on", async () => {
    signIn("pm-out", "Project Manager");
    const rfi = createRfi({
      org_id: ORG,
      project_id: projectId,
      subject: "Levels",
      question: "Which datum?",
    } as Parameters<typeof createRfi>[0]);
    await expect(answerRfiAction(rfi.id, "Mine")).rejects.toThrow("Permission denied");
    expect((await decideChangeOrderAction(change(10).id, "approved")).ok).toBe(false);
  });

  it("commits a purchase order to the budget once", async () => {
    signIn("pm-in", "Project Manager");
    const po = createPO({
      org_id: ORG,
      project_id: projectId,
      supplier_id: "s",
      currency: "TTD",
      fx_rate: 1,
      lines: [{ description: "Pipe", qty: 2, unit_price: 100, cost_code_id: code() }],
      task_ids: [],
    });
    expect((await submitPOAction(po.id)).ok).toBe(true);
    expect((await submitPOAction(po.id)).ok).toBe(false);
    const approval = listApprovals().find((a) => a.entity_id === po.id)!;
    expect((await decideApprovalAction(approval.id, "approved")).ok).toBe(true);
    expect((await decideApprovalAction(approval.id, "approved")).ok).toBe(false);
    expect(
      budgetLineRows(projectId).reduce((s, l) => s + l.committed_base, 0)
    ).toBe(200);
  });
});
