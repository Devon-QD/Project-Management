import { describe, expect, it } from "vitest";

import {
  advancePunchStatus,
  answerRfi,
  createChangeOrder,
  createInspection,
  createPunch,
  createRfi,
  listPunch,
  listRfis,
  listTrash,
  restoreTrash,
  punchDeleteBlock,
  softDelete,
} from "@/modules/field-control/store";

const ORG = "00000000-0000-4000-8000-000000000001";
const PROJ_A = `proj-a-${Date.now().toString(36)}`;
const PROJ_B = `proj-b-${Date.now().toString(36)}`;

describe("field-control store", () => {
  it("scopes RFIs and punch by project_id", () => {
    const rfiA = createRfi({
      org_id: ORG,
      project_id: PROJ_A,
      subject: "A only",
      question: "q",
    });
    createRfi({
      org_id: ORG,
      project_id: PROJ_B,
      subject: "B only",
      question: "q",
    });
    expect(listRfis(PROJ_A).some((r) => r.id === rfiA.id)).toBe(true);
    expect(listRfis(PROJ_A).every((r) => r.project_id === PROJ_A)).toBe(true);
    expect(listRfis(PROJ_B).every((r) => r.project_id === PROJ_B)).toBe(true);
  });

  it("answers RFI and advances punch through workflow", () => {
    const rfi = createRfi({
      org_id: ORG,
      project_id: PROJ_A,
      subject: "Answer me",
      question: "?",
    });
    const answered = answerRfi(rfi.id, "Yes");
    expect(answered?.status).toBe("answered");
    expect(answered?.answer).toBe("Yes");

    const punch = createPunch({
      org_id: ORG,
      project_id: PROJ_A,
      title: "Paint",
      location: "Bay",
    });
    expect(advancePunchStatus(punch.id)?.status).toBe("in_progress");
    expect(advancePunchStatus(punch.id)?.status).toBe("ready_for_inspection");
    expect(advancePunchStatus(punch.id)?.status).toBe("closed");
    expect(advancePunchStatus(punch.id)?.status).toBe("closed");
  });

  it("stamps punch updated_at so a stale advance can be detected", () => {
    const punch = createPunch({
      org_id: ORG,
      project_id: PROJ_A,
      title: "Stale advance",
      location: "Bay",
    });
    punch.updated_at = "2020-01-01T00:00:00.000Z";
    const next = advancePunchStatus(punch.id);
    expect(next?.updated_at).toBeTruthy();
    expect(next?.updated_at).not.toBe("2020-01-01T00:00:00.000Z");
  });

  it("failing inspection creates punch on same project", () => {
    const insp = createInspection({
      org_id: ORG,
      project_id: PROJ_A,
      title: "Pour QA",
      result: "fail",
    });
    expect(insp.punch_id).toBeTruthy();
    const punch = listPunch(PROJ_A).find((p) => p.id === insp.punch_id);
    expect(punch?.title).toContain("QA fail: Pour QA");
    expect(punch?.project_id).toBe(PROJ_A);
  });

  it("allows delete of user-created punch and blocks inspection punch", () => {
    const userPunch = createPunch({
      org_id: ORG,
      project_id: PROJ_A,
      title: "User crack",
      location: "Bay 2",
      created_by: "user-1",
    });
    expect(punchDeleteBlock(userPunch.id)).toBeNull();
    const insp = createInspection({
      org_id: ORG,
      project_id: PROJ_A,
      title: "Fail pour",
      result: "fail",
    });
    expect(insp.punch_id).toBeTruthy();
    expect(punchDeleteBlock(insp.punch_id!)).toMatch(/inspection/i);
  });

  it("soft-delete and restore move items through trash", () => {
    const rfi = createRfi({
      org_id: ORG,
      project_id: PROJ_A,
      subject: "Trash me",
      question: "x",
    });
    softDelete("rfi", rfi.id);
    expect(listRfis(PROJ_A).some((r) => r.id === rfi.id)).toBe(false);
    expect(listTrash(PROJ_A).some((t) => t.id === rfi.id && t.kind === "rfi")).toBe(
      true
    );
    restoreTrash("rfi", rfi.id);
    expect(listRfis(PROJ_A).some((r) => r.id === rfi.id)).toBe(true);
  });

  it("creates CO with linked RFI", () => {
    const rfi = createRfi({
      org_id: ORG,
      project_id: PROJ_A,
      subject: "Link",
      question: "q",
    });
    const co = createChangeOrder({
      org_id: ORG,
      project_id: PROJ_A,
      title: "Extra work",
      amount_base: 1000,
      schedule_impact_days: 1,
      linked_rfi_id: rfi.id,
    });
    expect(co.status).toBe("pending");
    expect(co.linked_rfi_id).toBe(rfi.id);
    expect(co.cost_code_id).toBeNull();
  });
});
