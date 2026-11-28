import { describe, expect, it } from "vitest";

import {
  assessHealth,
  plannedPctAt,
  isoDay,
  projectRowDates,
  sCurve,
  scheduleDateSpan,
  scheduleVariance,
  weightedPctComplete,
} from "@/lib/schedule/progress";
import type { Task } from "@/modules/tasks/store";

function task(p: Partial<Task> & Pick<Task, "id">): Task {
  return {
    org_id: "o",
    project_id: "p",
    title: p.id,
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: null,
    end_date: null,
    progress: 0,
    parent_id: null,
    dependencies: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: "2026-01-01T00:00:00Z",
    ...p,
  };
}

const tasks = [
  task({ id: "a", start_date: "2026-01-01", end_date: "2026-01-10", status: "done", progress: 100 }),
  task({ id: "b", start_date: "2026-01-11", end_date: "2026-01-30", status: "in_progress", progress: 50 }),
];

describe("duration-weighted progress", () => {
  it("weights % complete by task duration", () => {
    // (10 × 100 + 20 × 50) / 30 = 66.7
    expect(weightedPctComplete(tasks)).toBe(67);
  });

  it("ignores parents (rolled up) and cancelled tasks", () => {
    const withParent = [
      task({ id: "p", start_date: "2026-01-01", end_date: "2026-01-30", progress: 0 }),
      ...tasks.map((t) => ({ ...t, parent_id: "p" })),
      task({ id: "x", start_date: "2026-01-01", end_date: "2026-03-01", status: "cancelled" }),
    ];
    expect(weightedPctComplete(withParent)).toBe(67);
  });

  it("does not count N/A leaves as incomplete", () => {
    const mixed = [
      task({
        id: "done",
        start_date: "2026-01-01",
        end_date: "2026-01-04",
        status: "done",
        progress: 100,
      }),
      task({
        id: "na",
        start_date: "2026-01-05",
        end_date: "2026-01-08",
        status: "na",
        progress: 0,
      }),
      task({
        id: "open",
        start_date: "2026-01-09",
        end_date: "2026-01-12",
        status: "todo",
        progress: 0,
      }),
    ];
    // 4 calendar days at 100% + 4 N/A excluded + 4 at 0% = 50%
    expect(weightedPctComplete(mixed)).toBe(50);
    expect(
      weightedPctComplete([
        task({
          id: "only-na",
          start_date: "2026-01-01",
          end_date: "2026-01-08",
          status: "na",
        }),
      ])
    ).toBe(100);
  });

  it("plans linearly across baseline dates", () => {
    expect(plannedPctAt(tasks, isoDay("2026-01-10"))).toBeCloseTo((10 / 30) * 100, 5);
    const baseline = new Map([["b", { start: "2026-01-11", end: "2026-01-20" }]]);
    // a fully planned (10) + b fully planned (10) of 20 total weight.
    expect(plannedPctAt(tasks, isoDay("2026-01-20"), baseline)).toBeCloseTo(100, 5);
  });

  it("ends the actual S-curve exactly on % complete at the as-of date", () => {
    const curve = sCurve(tasks, { asOf: "2026-01-20" });
    const at = curve.find((p) => p.date === "2026-01-20")!;
    expect(at.actual).toBeCloseTo(66.7, 1);
    expect(curve.filter((p) => p.date > "2026-01-20").every((p) => p.actual === null)).toBe(true);
    const actuals = curve.map((p) => p.actual).filter((v): v is number => v != null);
    expect([...actuals].sort((x, y) => x - y)).toEqual(actuals);
  });

  it("reports schedule variance in points and days", () => {
    const sv = scheduleVariance(tasks, { asOf: "2026-01-30" });
    expect(sv.plannedPct).toBe(100);
    expect(sv.actualPct).toBeCloseTo(66.7, 1);
    expect(sv.svPts).toBeCloseTo(-33.3, 1);
    expect(sv.svDays).toBeLessThan(0);
    expect(sv.spi).toBeCloseTo(0.667, 2);
  });
});

describe("scheduleDateSpan", () => {
  it("uses min start and max finish of live dated tasks", () => {
    expect(scheduleDateSpan(tasks)).toEqual({
      start: "2026-01-01",
      end: "2026-01-30",
    });
  });

  it("ignores deleted, cancelled, and N/A tasks and does not invent dates", () => {
    expect(
      scheduleDateSpan([
        task({
          id: "gone",
          start_date: "2025-01-01",
          end_date: "2025-12-31",
          deleted_at: "2026-01-01T00:00:00Z",
        }),
        task({
          id: "x",
          start_date: "2025-06-01",
          end_date: "2025-06-30",
          status: "cancelled",
        }),
        task({
          id: "na",
          start_date: "2028-01-01",
          end_date: "2028-01-02",
          status: "na",
        }),
      ])
    ).toEqual({ start: null, end: null });
  });

  it("falls back to schedule dates only when the project row is empty", () => {
    expect(
      projectRowDates({ start_date: null, end_date: null }, tasks)
    ).toEqual({ start_date: "2026-01-01", end_date: "2026-01-30" });
    expect(
      projectRowDates(
        { start_date: "2026-02-01", end_date: "2026-03-01" },
        tasks
      )
    ).toEqual({ start_date: "2026-02-01", end_date: "2026-03-01" });
  });
});

describe("assessHealth", () => {
  it("is n/a without tasks", () => {
    expect(assessHealth({ taskCount: 0, spi: 1, overdueCount: 0, criticalOverdueCount: 0, blockedCount: 0 }).health).toBe("na");
  });
  it("is red for a critical-path overdue task and lists reasons", () => {
    const h = assessHealth({ taskCount: 3, spi: 0.97, cpi: 1.1, overdueCount: 1, criticalOverdueCount: 1, blockedCount: 0 });
    expect(h.health).toBe("red");
    expect(h.reasons.join(" ")).toMatch(/critical-path/);
  });
  it("is amber for SPI between 0.85 and 0.95", () => {
    expect(assessHealth({ taskCount: 3, spi: 0.9, overdueCount: 0, criticalOverdueCount: 0, blockedCount: 0 }).health).toBe("amber");
  });
  it("is green with good indices", () => {
    expect(assessHealth({ taskCount: 3, spi: 1, cpi: 1, overdueCount: 0, criticalOverdueCount: 0, blockedCount: 0 }).health).toBe("green");
  });
  it("names at-risk tasks without changing RAG", () => {
    const h = assessHealth({
      taskCount: 3,
      spi: 1,
      cpi: 1,
      overdueCount: 0,
      criticalOverdueCount: 0,
      blockedCount: 0,
      atRiskCount: 1,
    });
    expect(h.health).toBe("green");
    expect(h.reasons.join(" ")).toMatch(/at risk from late delivery/);
  });
});
