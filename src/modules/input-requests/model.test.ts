import { describe, expect, it } from "vitest";

import {
  blockedPulseSummary,
  daysUntil,
  deadlineLabel,
  inputRequestHref,
  inputRequestLastActivity,
  inputRequestMoveRefusal,
  moveStatus,
  openRequestsFirst,
  type InputRequest,
} from "@/modules/input-requests/model";

const open = { status: "open" as const, from_user_id: "asker", to_user_id: "asked" };

describe("who may move a request", () => {
  it("only the person asked answers or acknowledges", () => {
    expect(inputRequestMoveRefusal(open, "answer", "asked")).toBeNull();
    expect(inputRequestMoveRefusal(open, "acknowledge", "asked")).toBeNull();
    expect(inputRequestMoveRefusal(open, "answer", "asker")).toMatch(/addressed to/);
    expect(inputRequestMoveRefusal(open, "acknowledge", "someone")).toMatch(/addressed to/);
    // Managing tasks does not let you answer for someone else.
    expect(inputRequestMoveRefusal(open, "answer", "pm", true)).toMatch(/addressed to/);
  });

  it("the asker, or someone who manages tasks, cancels", () => {
    expect(inputRequestMoveRefusal(open, "cancel", "asker")).toBeNull();
    expect(inputRequestMoveRefusal(open, "cancel", "asked")).toMatch(/Only the person who asked/);
    expect(inputRequestMoveRefusal(open, "cancel", "pm", true)).toBeNull();
  });

  it("only open requests move", () => {
    for (const status of ["answered", "acknowledged", "cancelled"] as const) {
      const r = { ...open, status };
      expect(inputRequestMoveRefusal(r, "answer", "asked")).toMatch(/already/);
      expect(inputRequestMoveRefusal(r, "cancel", "asker", true)).toMatch(/already/);
    }
  });

  it("maps moves to statuses", () => {
    expect(moveStatus("answer")).toBe("answered");
    expect(moveStatus("acknowledge")).toBe("acknowledged");
    expect(moveStatus("cancel")).toBe("cancelled");
  });
});

describe("words and links", () => {
  it("writes the Blocked pulse summary within 280 characters", () => {
    expect(blockedPulseSummary("Bo Builder", "Which  mix\nfor the slab?")).toBe(
      "Waiting on Bo Builder: Which mix for the slab?"
    );
    const long = blockedPulseSummary("Bo", "x".repeat(400));
    expect(long).toHaveLength(280);
    expect(long.endsWith("…")).toBe(true);
  });

  it("says how far the deadline is", () => {
    expect(daysUntil("2026-12-08", "2026-12-05")).toBe(3);
    expect(deadlineLabel("2026-12-05", "2026-12-05")).toBe("Due today");
    expect(deadlineLabel("2026-12-06", "2026-12-05")).toBe("Due tomorrow");
    expect(deadlineLabel("2026-12-09", "2026-12-05")).toBe("Due in 4 days");
    expect(deadlineLabel("2026-12-04", "2026-12-05")).toBe("1 day overdue");
    expect(deadlineLabel("2026-12-01", "2026-12-05")).toBe("4 days overdue");
    expect(deadlineLabel(null, "2026-12-05")).toBeNull();
  });

  it("deep-links to the request in the task drawer", () => {
    expect(inputRequestHref({ id: "r1", project_id: "p1", task_id: "t1" })).toBe(
      "/projects/p1/tasks?task=t1&highlight=request-r1"
    );
  });

  it("sits on the timeline at its latest change", () => {
    expect(
      inputRequestLastActivity({
        created_at: "2026-12-01T00:00:00Z",
        answered_at: "2026-12-03T00:00:00Z",
        acknowledged_at: null,
        cancelled_at: null,
      })
    ).toBe("2026-12-03T00:00:00Z");
  });

  it("lists open requests blockers first, then by deadline", () => {
    const r = (id: string, p: Partial<InputRequest>) =>
      ({ id, status: "open", blocking: false, deadline: null, created_at: "2026-12-01", ...p }) as InputRequest;
    const out = openRequestsFirst([
      r("late-deadline", { deadline: "2026-12-20" }),
      r("closed", { status: "answered", blocking: true }),
      r("blocker", { blocking: true, deadline: "2026-12-30" }),
      r("early", { deadline: "2026-12-06" }),
    ]).map((x) => x.id);
    expect(out).toEqual(["blocker", "early", "late-deadline"]);
  });
});
