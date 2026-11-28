import { describe, expect, it } from "vitest";

import { isAtRisk, isOpenAtRisk } from "@/modules/tasks/at-risk";

describe("at-risk flag", () => {
  it("is a dedicated flag, not inferred from priority or blocked", () => {
    expect(isAtRisk({ at_risk: true })).toBe(true);
    expect(isAtRisk({ at_risk: false })).toBe(false);
    expect(isAtRisk({})).toBe(false);
    expect(isAtRisk({ at_risk: null })).toBe(false);
  });

  it("drops completed / N/A / cancelled from the open signal", () => {
    expect(isOpenAtRisk({ at_risk: true, status: "todo" })).toBe(true);
    expect(isOpenAtRisk({ at_risk: true, status: "done" })).toBe(false);
    expect(isOpenAtRisk({ at_risk: true, status: "na" })).toBe(false);
    expect(isOpenAtRisk({ at_risk: true, status: "cancelled" })).toBe(false);
  });
});
