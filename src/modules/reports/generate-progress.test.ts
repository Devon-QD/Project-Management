import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { createProjectFromWizard } from "@/modules/projects/store";
import { buildProjectReport } from "@/modules/reports/build";
import {
  GENERATE_SECTION_TOTAL,
  generateStatusLine,
  pdfStatusLine,
  summarizeGenerateProgress,
} from "@/modules/reports/generate-progress";

const period = { from: "2026-11-16", to: "2026-11-22" };
const now = new Date("2026-11-25T12:00:00Z");

describe("generate progress", () => {
  it("names steps with schedule and section counts", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "GEN-MOD",
      name: "Generate modal",
      creator: { id: "u1", name: "Tester" },
    });
    const d = buildProjectReport({
      projectId: p.id,
      period,
      generatedBy: "Tester",
      now,
    });
    const summary = summarizeGenerateProgress(d);
    expect(summary.sectionTotal).toBe(GENERATE_SECTION_TOTAL);
    expect(summary.sectionCount).toBeGreaterThan(0);
    expect(summary.sectionCount).toBeLessThanOrEqual(GENERATE_SECTION_TOTAL);
    expect(generateStatusLine("project", null)).toBe("Loading project…");
    expect(generateStatusLine("schedule", summary)).toBe(
      `Building schedule… ${summary.tasks} of ${summary.tasks} tasks`
    );
    expect(generateStatusLine("modules", summary)).toMatch(
      new RegExp(
        `Collecting modules… ${summary.sectionCount} of ${summary.sectionTotal} sections`
      )
    );
    expect(generateStatusLine("save", summary)).toMatch(/Saving report…/);
    expect(pdfStatusLine("opening")).toBe("Opening report…");
    expect(pdfStatusLine("writing")).toBe("Writing PDF…");
  });
});
