import { beforeEach, describe, expect, it, vi } from "vitest";

const touch = vi.fn();

vi.mock("@/lib/persistence/state", async () => {
  const actual = await vi.importActual<typeof import("@/lib/persistence/state")>(
    "@/lib/persistence/state"
  );
  return {
    ...actual,
    touch: (...args: unknown[]) => touch(...args),
  };
});

import {
  recordRun,
  updateRun,
  upsertWeeklySchedule,
} from "@/modules/reports/store";

describe("report store SQL dirty marks", () => {
  beforeEach(() => {
    touch.mockClear();
  });

  it("touches report_runs on recordRun", () => {
    recordRun({
      schedule_id: null,
      kind: "project_report",
      project_id: "p1",
      title: "t",
      html: "",
      emailed_to: [],
      data: null,
    });
    expect(touch).toHaveBeenCalledWith("report_runs");
  });

  it("touches report_runs on updateRun", () => {
    const run = recordRun({
      schedule_id: null,
      kind: "project_report",
      project_id: "p1",
      title: "t",
      html: "",
      emailed_to: [],
      data: null,
    });
    touch.mockClear();
    updateRun(run.id, { narrative: "n" });
    expect(touch).toHaveBeenCalledWith("report_runs");
  });

  it("touches report_schedules on upsertWeeklySchedule", () => {
    upsertWeeklySchedule({
      org_id: "o1",
      project_id: "p-sched-touch",
      recipients: ["a@b.c"],
      enabled: true,
    });
    expect(touch).toHaveBeenCalledWith("report_schedules");
  });
});
