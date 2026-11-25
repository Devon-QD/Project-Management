import { describe, expect, it } from "vitest";

import { projectKpis, sCurvePoints } from "@/lib/dashboard/kpis";
import type { Task } from "@/modules/tasks/store";

const base = {
  org_id: "o",
  project_id: "p",
  description: "",
  priority: "medium" as const,
  assignee_id: null,
  assignee_name: null,
  parent_id: null,
  depends_on: [] as string[],
  checklist: [],
  version: 1,
  deleted_at: null,
  updated_at: new Date().toISOString(),
};

describe("dashboard kpis", () => {
  it("computes pct complete and health", () => {
    const tasks: Task[] = [
      {
        ...base,
        id: "1",
        title: "A",
        status: "done",
        progress: 100,
        start_date: "2026-01-01",
        end_date: "2026-01-05",
      },
      {
        ...base,
        id: "2",
        title: "B",
        status: "in_progress",
        progress: 40,
        start_date: "2026-01-05",
        end_date: "2026-01-15",
      },
    ];
    const k = projectKpis(tasks);
    expect(k.pctComplete).toBe(70);
    expect(k.doneCount).toBe(1);
  });

  it("builds s-curve points", () => {
    const tasks: Task[] = [
      {
        ...base,
        id: "1",
        title: "A",
        status: "done",
        progress: 100,
        start_date: "2026-01-01",
        end_date: "2026-01-05",
      },
      {
        ...base,
        id: "2",
        title: "B",
        status: "todo",
        progress: 0,
        start_date: "2026-01-05",
        end_date: "2026-01-20",
      },
    ];
    const pts = sCurvePoints(tasks);
    expect(pts.length).toBeGreaterThan(0);
    expect(pts[0]).toHaveProperty("planned");
    expect(pts[0]).toHaveProperty("actual");
  });
});
