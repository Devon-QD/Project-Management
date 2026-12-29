import { describe, expect, it } from "vitest";

import { packageKpis, phaseStepsProgress } from "@/modules/procurement/packages/progress";
import {
  barTone,
  baselineDatesMoved,
  buildGanttRows,
  buildMasterGanttTaskRows,
  buildScale,
  compareWbs,
  defaultCollapsedParentIds,
  filterTasksByWbsPrefix,
  isoToDay,
  masterProjectGroupId,
  packagePct,
  packagePhases,
  rollupTasks,
  spanStats,
  timelineRange,
} from "@/modules/schedule/gantt-model";
import type { Task } from "@/modules/tasks/store";

function task(p: Partial<Task> & { id: string }): Task {
  return {
    org_id: "o",
    project_id: "p",
    title: p.id,
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: "2026-01-05",
    end_date: "2026-01-09",
    progress: 0,
    parent_id: null,
    dependencies: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: "",
    ...p,
  };
}

describe("gantt model", () => {
  it("isoToDay accepts ISO strings and Date values", () => {
    expect(isoToDay("2026-04-23")).toBe(isoToDay("2026-04-23T04:00:00.000Z"));
    expect(isoToDay(new Date("2026-04-23T04:00:00.000Z"))).toBe(
      isoToDay("2026-04-23")
    );
  });

  const tasks = [
    task({ id: "parent", start_date: null, end_date: null }),
    task({ id: "a", parent_id: "parent", start_date: "2026-01-05", end_date: "2026-01-09", progress: 100 }),
    task({ id: "b", parent_id: "parent", start_date: "2026-01-12", end_date: "2026-01-16", progress: 0 }),
    task({ id: "m", start_date: "2026-01-20", end_date: "2026-01-20", milestone: true }),
  ];

  it("excludes N/A children from parent % so they are not incomplete", () => {
    const r = rollupTasks([
      task({ id: "parent", start_date: "2026-01-05", end_date: "2026-01-16" }),
      task({
        id: "a",
        parent_id: "parent",
        start_date: "2026-01-05",
        end_date: "2026-01-09",
        progress: 100,
        status: "done",
      }),
      task({
        id: "b",
        parent_id: "parent",
        start_date: "2026-01-12",
        end_date: "2026-01-16",
        progress: 0,
        status: "na",
      }),
    ]).get("parent")!;
    expect(r.progress).toBe(100);
  });

  it("rolls child spans and duration-weighted progress into parents", () => {
    const r = rollupTasks(tasks).get("parent")!;
    expect(r.span).toEqual({ start: isoToDay("2026-01-05"), end: isoToDay("2026-01-16") });
    expect(r.progress).toBe(50);
  });

  it("keeps a manual summary's own dates and shows its tasks' span as the roll-up", () => {
    const list = [
      task({ id: "parent", start_date: "2026-01-05", end_date: "2026-01-09", schedule_mode: "manual" }),
      task({ id: "a", parent_id: "parent", start_date: "2026-01-05", end_date: "2026-01-09" }),
      task({ id: "b", parent_id: "parent", start_date: "2026-01-12", end_date: "2026-01-16" }),
    ];
    const r = rollupTasks(list).get("parent")!;
    expect(r.span).toEqual({ start: isoToDay("2026-01-05"), end: isoToDay("2026-01-09") });
    expect(r.rollup).toEqual({ start: isoToDay("2026-01-05"), end: isoToDay("2026-01-16") });
    // No mode (every summary before 1.23): rolls up as before, no roll-up bar.
    const plain = rollupTasks(list.map((t) => (t.id === "parent" ? { ...t, schedule_mode: null } : t))).get("parent")!;
    expect(plain.span).toEqual({ start: isoToDay("2026-01-05"), end: isoToDay("2026-01-16") });
    expect(plain.rollup).toBeUndefined();
    // A manual summary with no dates of its own still shows its tasks' span.
    const undated = rollupTasks(
      list.map((t) => (t.id === "parent" ? { ...t, start_date: null, end_date: null } : t))
    ).get("parent")!;
    expect(undated.span).toEqual({ start: isoToDay("2026-01-05"), end: isoToDay("2026-01-16") });
  });

  it("orders WBS depth-first, flags milestones, hides collapsed children", () => {
    const rows = buildGanttRows(tasks, new Set());
    expect(rows.map((r) => [r.task.id, r.depth, r.wbs])).toEqual([
      ["parent", 0, "1"],
      ["a", 1, "1.1"],
      ["b", 1, "1.2"],
      ["m", 0, "2"],
    ]);
    expect(rows.find((r) => r.task.id === "m")!.milestone).toBe(true);
    const collapsed = buildGanttRows(tasks, new Set(["parent"]));
    expect(collapsed.map((r) => r.task.id)).toEqual(["parent", "m"]);
    expect(collapsed[0]!.collapsed).toBe(true);
  });

  it("shows a one-day task as a day's work, not a milestone", () => {
    const day = task({ id: "d", start_date: "2026-01-20", end_date: "2026-01-20" });
    expect(buildGanttRows([day], new Set())[0]!.milestone).toBe(false);
  });

  it("orders siblings by stored WBS, not start date", () => {
    expect(compareWbs("1.2", "1.10")).toBeLessThan(0);
    const rows = buildGanttRows(
      [
        task({
          id: "root",
          wbs_code: "1",
          start_date: "2026-04-23",
          end_date: "2027-10-22",
        }),
        task({
          id: "later-wbs",
          parent_id: "root",
          wbs_code: "1.2",
          title: "Preliminaries",
          start_date: "2026-04-23",
          end_date: "2027-10-22",
        }),
        task({
          id: "earlier-wbs",
          parent_id: "root",
          wbs_code: "1.1",
          title: "Contract Award",
          start_date: "2026-04-23",
          end_date: "2026-06-30",
        }),
        task({
          id: "construction",
          parent_id: "root",
          wbs_code: "1.5",
          title: "Construction",
          start_date: "2026-04-23",
          end_date: "2027-10-01",
        }),
      ],
      new Set()
    );
    expect(rows.map((r) => r.task.id)).toEqual([
      "root",
      "earlier-wbs",
      "later-wbs",
      "construction",
    ]);
  });

  it("defaults collapse to WBS level 2 headings", () => {
    const tree = [
      task({ id: "root", wbs_code: "1" }),
      task({ id: "l2", parent_id: "root", wbs_code: "1.1" }),
      task({
        id: "l3",
        parent_id: "l2",
        wbs_code: "1.1.1",
        start_date: "2026-04-23",
        end_date: "2026-04-23",
      }),
    ];
    expect(defaultCollapsedParentIds(tree)).toEqual(["l2"]);
    const rows = buildGanttRows(tree, new Set(defaultCollapsedParentIds(tree)));
    expect(rows.map((r) => r.task.id)).toEqual(["root", "l2"]);
  });

  it("hides baseline slip until a date actually moves", () => {
    const t = task({
      id: "x",
      start_date: "2026-04-23",
      end_date: "2026-06-30",
    });
    expect(
      baselineDatesMoved(t, {
        start_date: "2026-04-23",
        end_date: "2026-06-30",
      })
    ).toBe(false);
    expect(
      baselineDatesMoved(t, {
        start_date: "2026-04-23",
        end_date: "2026-06-20",
      })
    ).toBe(true);
  });

  it("aligns week zoom to Mondays and includes today", () => {
    const today = isoToDay("2026-03-01");
    const range = timelineRange([{ start: isoToDay("2026-01-07"), end: isoToDay("2026-01-20") }], today, "week");
    expect(new Date(range.start * 86_400_000).getUTCDay()).toBe(1);
    expect(range.end).toBeGreaterThanOrEqual(today);
    const scale = buildScale(range, "week", today);
    expect(scale.bottom.every((c) => c.days === 7)).toBe(true);
    expect(scale.bottom.filter((c) => c.today)).toHaveLength(1);
  });

  it("marks weekends in day zoom and counts working days", () => {
    const start = isoToDay("2026-01-05");
    const scale = buildScale({ start, end: start + 6 }, "day", start);
    expect(scale.bottom.filter((c) => c.weekend)).toHaveLength(2);
    expect(spanStats({ start, end: start + 6 })).toEqual({ calendarDays: 7, workingDays: 5 });
  });

  it("derives bar tone from status, progress and dates", () => {
    const today = isoToDay("2026-02-01");
    const past = { start: isoToDay("2026-01-01"), end: isoToDay("2026-01-10") };
    expect(barTone("in_progress", past, 40, today)).toBe("overdue");
    expect(barTone("todo", past, 100, today)).toBe("done");
    expect(barTone("blocked", past, 10, today)).toBe("blocked");
    expect(barTone("na", past, 0, today)).toBe("na");
    expect(barTone("in_progress", { start: today, end: today + 3 }, 10, today)).toBe("active");
  });

  it("builds A–H phase spans with N/A excluded from %", () => {
    const phases = packagePhases(
      [
        { phase_id: "A", status: "done", planned_start: "2026-01-05", planned_end: "2026-01-07" },
        { phase_id: "A", status: "na", planned_start: "2026-01-08", planned_end: "2026-01-08" },
        { phase_id: "A", status: "in_progress", planned_start: "2026-01-09", planned_end: "2026-01-14" },
      ],
      [
        { id: "A", name: "Planning" },
        { id: "B", name: "Docs" },
      ]
    );
    expect(phases[0]).toMatchObject({ start: "2026-01-05", end: "2026-01-14", pct: 75, status: "in_progress" });
    expect(phases[1]).toMatchObject({ start: null, pct: 0, status: "not_started" });
  });

  it("gives phases and packages the progress Procurement shows", () => {
    const step = (key: string, phase_id: string, status: "not_started" | "in_progress" | "done" | "na") => ({ key, phase_id, status, planned_start: null, planned_end: null });
    const steps = [
      ...["1", "2", "3", "4"].map((k) => step(k, "A", "done")),
      step("5", "A", "in_progress"),
      step("6", "B", "na"),
      ...Array.from({ length: 22 }, (_, i) => step(`c${i}`, "B", "not_started")),
    ];
    const phases = packagePhases(steps, [{ id: "A", name: "Planning" }, { id: "B", name: "Docs" }, { id: "C", name: "None" }]);
    expect(phases.map((p) => p.pct)).toEqual([90, 0, 0]);
    expect(phases[0]!.pct).toBe(phaseStepsProgress(steps, "A").pct);
    expect(packagePct(phases)).toBe(packageKpis(steps, "2026-12-29").overallPct);
    expect(packagePct(phases)).toBe(17);
  });

  it("filters WBS prefix without matching 1.20 as 1.2", () => {
    const rows = [
      task({ id: "a", project_id: "p1", wbs_code: "1.2" }),
      task({ id: "b", project_id: "p1", wbs_code: "1.2.1" }),
      task({ id: "c", project_id: "p1", wbs_code: "1.20" }),
      task({ id: "d", project_id: "p1", wbs_code: "1.3" }),
    ];
    expect(filterTasksByWbsPrefix(rows, "1.2").map((t) => t.id)).toEqual([
      "a",
      "b",
    ]);
  });

  it("keeps master Gantt groups in membership order, not start date", () => {
    const later = task({
      id: "late-root",
      project_id: "late",
      title: "Late job",
      wbs_code: "1",
      start_date: "2026-06-01",
      end_date: "2026-06-10",
    });
    const earlier = task({
      id: "early-root",
      project_id: "early",
      title: "Early job",
      wbs_code: "1",
      start_date: "2026-01-01",
      end_date: "2026-01-10",
    });
    const grouped = buildMasterGanttTaskRows(
      [{ projectId: "late" }, { projectId: "early" }],
      [earlier, later],
      new Set()
    );
    expect(grouped.map((g) => g.projectId)).toEqual(["late", "early"]);
    expect(grouped[0]?.rows.map((r) => r.task.id)).toEqual(["late-root"]);
    expect(grouped[1]?.rows.map((r) => r.task.id)).toEqual(["early-root"]);
    expect(masterProjectGroupId("late")).toBe("project:late");
  });
});
