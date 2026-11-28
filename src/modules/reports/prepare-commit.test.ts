import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { DEMO_ORG_ID } from "@/lib/permissions";
import { createProjectFromWizard } from "@/modules/projects/store";
import {
  commitPreparedProjectReport,
  prepareProjectReport,
} from "@/modules/reports/runner";
import { listRuns } from "@/modules/reports/store";

const period = { from: "2026-11-16", to: "2026-11-22" };

describe("prepare then commit report", () => {
  it("does not record a run until commit", () => {
    const { project: p } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      code: "GEN-PRE",
      name: "Generate prepare",
      creator: { id: "u1", name: "Tester" },
    });
    const before = listRuns(p.id).length;
    const prepared = prepareProjectReport({
      projectId: p.id,
      period,
      generatedBy: { id: "u1", name: "Tester" },
    });
    expect(listRuns(p.id)).toHaveLength(before);
    expect(prepared.data.project.id).toBe(p.id);
    const run = commitPreparedProjectReport(prepared);
    expect(listRuns(p.id)).toHaveLength(before + 1);
    expect(run.id).toBeTruthy();
    expect(run.data?.project.id).toBe(p.id);
  });
});
