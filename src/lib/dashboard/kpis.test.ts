import { describe, expect, it } from "vitest";

import {
  matchesPortfolioFilter,
  projectKpis,
  sCurvePoints,
  togglePortfolioFilter,
} from "@/lib/dashboard/kpis";
import type { Task } from "@/modules/tasks/store";

const base = {
  org_id: "o",
  project_id: "p",
  description: "",
  priority: "medium" as const,
  assignee_id: null,
  assignee_name: null,
  parent_id: null,
  dependencies: [],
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
    const k = projectKpis(tasks, null, "2026-01-10");
    // Duration-weighted: (5 days × 100 + 11 days × 40) / 16 days = 58.75
    expect(k.pctComplete).toBe(59);
    expect(k.doneCount).toBe(1);
  });

  it("rates a project with no tasks as n/a, not delayed", () => {
    const k = projectKpis([], null);
    expect(k.health).toBe("na");
    expect(k.pctComplete).toBe(0);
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
    const pts = sCurvePoints(tasks, null, "2026-01-08");
    expect(pts.length).toBeGreaterThan(0);
    expect(pts[pts.length - 1]!.planned).toBe(100);
    expect(pts[0]).toHaveProperty("planned");
    expect(pts[0]).toHaveProperty("actual");
  });

  it("filters portfolio rows from KPI cards and toggles clear", () => {
    const green = { health: "green" as const, overdueCount: 0 };
    const amber = { health: "amber" as const, overdueCount: 2 };
    const red = { health: "red" as const, overdueCount: 0 };
    const na = { health: "na" as const, overdueCount: 1 };

    expect(matchesPortfolioFilter(green, null)).toBe(true);
    expect(matchesPortfolioFilter(green, "all")).toBe(true);
    expect(matchesPortfolioFilter(green, "on_track")).toBe(true);
    expect(matchesPortfolioFilter(amber, "on_track")).toBe(false);
    expect(matchesPortfolioFilter(amber, "at_risk")).toBe(true);
    expect(matchesPortfolioFilter(red, "at_risk")).toBe(true);
    expect(matchesPortfolioFilter(green, "at_risk")).toBe(false);
    expect(matchesPortfolioFilter(amber, "overdue")).toBe(true);
    expect(matchesPortfolioFilter(na, "overdue")).toBe(true);
    expect(matchesPortfolioFilter(red, "overdue")).toBe(false);

    expect(togglePortfolioFilter(null, "at_risk")).toBe("at_risk");
    expect(togglePortfolioFilter("at_risk", "at_risk")).toBe(null);
    expect(togglePortfolioFilter("at_risk", "overdue")).toBe("overdue");
  });
});
