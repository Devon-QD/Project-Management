import { describe, expect, it } from "vitest";

import { canEditTaskAs } from "@/lib/permissions/ui-scope";

const own = {
  id: "t1",
  assignee_id: "site-1",
  ball_in_court_id: null as string | null,
};
const other = {
  id: "t2",
  assignee_id: "pm-1",
  ball_in_court_id: "pm-1" as string | null,
};

describe("Site Staff own-scope on UI", () => {
  it("lets Site Staff edit a task they own", () => {
    expect(canEditTaskAs("Site Staff", "site-1", own)).toBe(true);
  });

  it("hides edit on someone else's task", () => {
    expect(canEditTaskAs("Site Staff", "site-1", other)).toBe(false);
  });

  it("lets a Project Manager edit either", () => {
    expect(canEditTaskAs("Project Manager", "pm-1", own)).toBe(true);
    expect(canEditTaskAs("Project Manager", "pm-1", other)).toBe(true);
  });
});
