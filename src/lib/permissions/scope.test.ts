import { describe, expect, it } from "vitest";

import { fieldEditScopeNeeded, taskEditScopeNeeded } from "@/lib/permissions/scope";

describe("permission scope helpers", () => {
  const session = {
    sub: "user-a",
    full_name: "Alex Site",
    email: "alex@example.com",
  };

  it("task edit is own for assignee and ball-in-court", () => {
    expect(
      taskEditScopeNeeded(session, { assignee_id: "user-a", ball_in_court_id: null })
    ).toBe("own");
    expect(
      taskEditScopeNeeded(session, {
        assignee_id: "user-b",
        ball_in_court_id: "user-a",
      })
    ).toBe("own");
    expect(
      taskEditScopeNeeded(session, {
        assignee_id: "user-b",
        ball_in_court_id: null,
      })
    ).toBe("project");
  });

  it("field edit matches author id or name", () => {
    expect(fieldEditScopeNeeded(session, "user-a")).toBe("own");
    expect(fieldEditScopeNeeded(session, "Alex Site")).toBe("own");
    expect(fieldEditScopeNeeded(session, "alex@example.com")).toBe("own");
    expect(fieldEditScopeNeeded(session, "Someone Else")).toBe("project");
  });
});