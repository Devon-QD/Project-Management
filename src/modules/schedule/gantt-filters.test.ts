import { describe, expect, it } from "vitest";

import { buildGanttRows, isoToDay } from "@/modules/schedule/gantt-model";
import {
  isAtRiskRow,
  isMissedDeadlineRow,
  keepWithAncestors,
  rowMatches,
  scheduleStats,
  timeLeftLabel,
} from "@/modules/schedule/gantt-filters";
import { projectKpis } from "@/lib/dashboard/kpis";
import { dueCounts } from "@/modules/tasks/overdue";
import type { Task } from "@/modules/tasks/store";

const t = (p: Partial<Task> & { id: string }): Task =>
  ({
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
    deleted_at: null,
    ...p,
  }) as Task;

const today = isoToDay("2027-03-10");

const tasks = [
  t({ id: "root", title: "Civil" }),
  t({ id: "mid", parent_id: "root" }),
  t({ id: "late", parent_id: "mid", start_date: "2027-02-01", end_date: "2027-03-01" }),
  t({ id: "behind", parent_id: "mid", start_date: "2027-03-01", end_date: "2027-03-15", progress: 10 }),
  t({ id: "fine", parent_id: "root", start_date: "2027-03-01", end_date: "2027-03-15", progress: 80 }),
  t({ id: "flag", start_date: "2027-06-01", end_date: "2027-06-30", at_risk: true }),
  t({ id: "mine", start_date: "2027-03-12", end_date: "2027-03-14", assignee_id: "u1" }),
  t({ id: "done", start_date: "2027-01-01", end_date: "2027-01-05", status: "done", progress: 100 }),
];
const rows = buildGanttRows(tasks, new Set());
const row = (id: string) => rows.find((r) => r.task.id === id)!;
const ctx = { today, critical: (id: string) => id === "fine", actorId: "u1" };

describe("schedule summary counts", () => {
  it("counts a late task once, not again through its parents", () => {
    const s = scheduleStats(rows, ctx.critical, today);
    expect(s.overdue).toBe(1);
    expect(s.total).toBe(6); // leaves only
    expect(s.critical).toBe(1);
  });

  it("at risk = flagged, or due within 2 weeks and behind plan", () => {
    expect(isAtRiskRow(row("behind"), today)).toBe(true);
    expect(isAtRiskRow(row("fine"), today)).toBe(false);
    expect(isAtRiskRow(row("flag"), today)).toBe(true);
    expect(isAtRiskRow(row("late"), today)).toBe(false); // already overdue
    expect(isAtRiskRow(row("done"), today)).toBe(false);
    expect(scheduleStats(rows, ctx.critical, today).atRisk).toBe(2);
  });
});

describe("the same figures as Overview", () => {
  const plan = [
    // Rescheduled past today, planned finish missed: behind plan.
    t({ id: "moved", start_date: "2027-03-01", end_date: "2027-03-20", baseline_due: "2027-03-05" }),
    // Finish passed, but the plan was later: needs an update, not overdue.
    t({ id: "early", start_date: "2027-03-01", end_date: "2027-03-08", baseline_due: "2027-03-30" }),
    t({ id: "stuck", status: "blocked", start_date: "2027-03-01", end_date: "2027-03-04" }),
    t({ id: "off", inactive: true, start_date: "2027-01-01", end_date: "2027-01-31", progress: 90 }),
    t({ id: "part", start_date: "2027-03-01", end_date: "2027-03-31", progress: 45 }),
    t({ id: "done2", status: "done", start_date: "2027-02-01", end_date: "2027-02-03", progress: 0 }),
  ];
  const s = scheduleStats(buildGanttRows(plan, new Set()), () => false, today);
  const o = projectKpis(plan, null, "2027-03-10");
  const d = dueCounts(plan, "2027-03-10");

  it("progress, overdue and blocked agree", () => {
    expect(s.progress).toBe(o.pctComplete);
    expect([s.overdue, o.overdueCount, d.behind_plan]).toEqual([2, 2, 2]);
    expect([s.blocked, o.blockedCount, d.blocked]).toEqual([1, 1, 1]);
  });
});

describe("quick filters", () => {
  it("never match summary rows directly", () => {
    expect(rowMatches("overdue", row("mid"), ctx)).toBe(false);
  });

  it("my tasks and next 2 weeks", () => {
    expect(rowMatches("mine", row("mine"), ctx)).toBe(true);
    expect(rowMatches("mine", row("fine"), ctx)).toBe(false);
    expect(rowMatches("next2w", row("mine"), ctx)).toBe(true);
    expect(rowMatches("next2w", row("flag"), ctx)).toBe(false);
    expect(rowMatches("next2w", row("done"), ctx)).toBe(false);
  });

  it("resource filter uses the assignment map", () => {
    const c = { ...ctx, resourceTaskIds: new Set(["fine"]) };
    expect(rowMatches("res:r1", row("fine"), c)).toBe(true);
    expect(rowMatches("res:r1", row("late"), c)).toBe(false);
  });

  it("missed deadline: finishes after its deadline, a contract's taking precedence", () => {
    const dl = [
      t({ id: "dl-late", start_date: "2027-03-01", end_date: "2027-03-12", deadline: "2027-03-10" }),
      t({ id: "dl-on", start_date: "2027-03-01", end_date: "2027-03-10", deadline: "2027-03-10" }),
      t({ id: "dl-done-late", start_date: "2027-03-01", end_date: "2027-03-12", deadline: "2027-03-10", status: "done", progress: 100 }),
      t({ id: "dl-cancelled", start_date: "2027-03-01", end_date: "2027-03-12", deadline: "2027-03-10", status: "cancelled" }),
      t({ id: "dl-none", start_date: "2027-03-01", end_date: "2027-03-12" }),
      // Own deadline is fine, but the contract's (earlier) one is missed.
      t({ id: "dl-contract", start_date: "2027-03-01", end_date: "2027-03-12", deadline: "2027-03-20", contract_deadline_id: "cd-1" }),
      t({ id: "dl-parent" }),
      t({ id: "dl-child", parent_id: "dl-parent", start_date: "2027-03-01", end_date: "2027-03-12", deadline: "2027-03-05" }),
    ];
    const dlRows = buildGanttRows(dl, new Set());
    const r = (id: string) => dlRows.find((x) => x.task.id === id)!;
    const contract: Record<string, string> = { "dl-contract": "2027-03-11" };
    const c = {
      ...ctx,
      deadline: (task: Task) =>
        task.contract_deadline_id && contract[task.id] ? contract[task.id]! : (task.deadline ?? null),
    };
    const hits = dlRows.filter((x) => rowMatches("missed_deadline", x, c)).map((x) => x.task.id);
    expect(hits).toEqual(["dl-late", "dl-done-late", "dl-contract", "dl-child"]);
    expect(isMissedDeadlineRow(r("dl-on"))).toBe(false);
    // Without a lookup the task's own deadline is used.
    expect(isMissedDeadlineRow(r("dl-contract"))).toBe(false);
    expect(isMissedDeadlineRow(r("dl-late"))).toBe(true);
  });

  it("keeps ancestors so the outline still reads", () => {
    const kept = keepWithAncestors(tasks, new Set(["late"])).map((x) => x.id);
    expect(kept).toEqual(["root", "mid", "late"]);
  });
});

describe("time left", () => {
  it("reads naturally", () => {
    expect(timeLeftLabel(today + 300, today)).toBe("10 months left");
    expect(timeLeftLabel(today + 21, today)).toBe("3 weeks left");
    expect(timeLeftLabel(today + 1, today)).toBe("1 day left");
    expect(timeLeftLabel(today, today)).toBe("Ends today");
    expect(timeLeftLabel(today - 2, today)).toBe("Ended 2 days ago");
  });
});
