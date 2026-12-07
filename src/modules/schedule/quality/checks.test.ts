/**
 * The 14-point schedule check (1.50.0) on hand-made snapshots: each check
 * passes on a clean schedule and fails on the fault it looks for.
 */
import { describe, expect, it } from "vitest";

import { computeCpmFast } from "@/lib/schedule/cpm-graph";
import type { CpmTask } from "@/lib/schedule/cpm";
import { runScheduleChecks } from "@/modules/schedule/quality/checks";
import { checkMovement, passedBefore, reviewUpdate } from "@/modules/schedule/quality/review";
import { criticalPathTest } from "@/modules/schedule/quality/snapshot";
import type { QualityLink, QualitySnapshot, QualityTask, ScheduleCheckId } from "@/modules/schedule/quality/types";

function task(id: string, over: Partial<QualityTask> = {}): QualityTask {
  return {
    id,
    uid: null,
    name: `Task ${id}`,
    wbs: null,
    parent: null,
    summary: false,
    milestone: false,
    start: "2027-01-04",
    finish: "2027-01-08",
    actualStart: null,
    actualFinish: null,
    progress: 0,
    complete: false,
    started: false,
    duration: 5,
    constraint: null,
    constraintDate: null,
    float: 0,
    critical: true,
    baselineStart: null,
    baselineFinish: null,
    hasResources: true,
    ...over,
  };
}

const fs = (pred: string, succ: string, over: Partial<QualityLink> = {}): QualityLink => ({
  pred,
  succ,
  type: "FS",
  lag: 0,
  ...over,
});

/** Start milestone → 20 tasks in a chain → finish milestone, status date before it all. */
function clean(over: Partial<QualitySnapshot> = {}): QualitySnapshot {
  const tasks: QualityTask[] = [task("start", { milestone: true, duration: 0, start: "2027-01-04", finish: "2027-01-04" })];
  const links: QualityLink[] = [];
  let prev = "start";
  for (let i = 1; i <= 20; i++) {
    const id = `t${i}`;
    tasks.push(task(id, { wbs: `1.${i}` }));
    links.push(fs(prev, id));
    prev = id;
  }
  tasks.push(task("finish", { milestone: true, duration: 0, start: "2027-06-30", finish: "2027-06-30" }));
  links.push(fs(prev, "finish"));
  return {
    statusDate: "2027-01-01",
    statusDateFrom: "project",
    baselineName: null,
    resourceLoaded: false,
    tasks,
    links,
    finish: "2027-06-30",
    baselineFinish: null,
    remainingDays: 120,
    finishFloatDays: null,
    cpTest: {
      taskId: "t1",
      taskName: "Task t1",
      delayDays: 100,
      finishBefore: "2027-06-30",
      finishAfter: "2027-11-17",
      movedDays: 140,
      pass: true,
    },
    ...over,
  };
}

const check = (s: QualitySnapshot, id: ScheduleCheckId) => runScheduleChecks(s).checks.find((c) => c.id === id)!;

describe("14-point schedule check", () => {
  it("a clean, linked schedule passes; checks that need a baseline or resources don't apply", () => {
    const r = runScheduleChecks(clean());
    expect(r.checks.map((c) => c.no)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    const status = Object.fromEntries(r.checks.map((c) => [c.id, c.status]));
    expect(status).toEqual({
      logic: "pass",
      leads: "pass",
      lags: "pass",
      rel_types: "pass",
      hard_constraints: "pass",
      high_float: "pass",
      negative_float: "pass",
      high_duration: "pass",
      invalid_dates: "pass",
      resources: "na",
      missed_tasks: "na",
      critical_path_test: "pass",
      cpli: "na",
      bei: "na",
    });
    expect(r.passed).toBe(10);
    expect(r.na).toBe(4);
    expect(check(clean(), "missed_tasks").note).toMatch(/Save a baseline/);
    expect(check(clean(), "resources").note).toMatch(/resource-loaded|No resources are assigned/);
  });

  it("missing logic: a dangling task fails, start and finish milestones may miss one side", () => {
    const s = clean();
    s.tasks.push(task("lonely", { name: "Lonely", wbs: "9" }));
    s.links.push(fs("t3", "dead"), fs("t5", "dead2"));
    s.tasks.push(task("dead", { name: "Dead end" }), task("dead2", { name: "Dead end 2" }));
    const c = check(s, "logic");
    expect(c.status).toBe("fail");
    expect(c.count).toBe(3);
    expect(c.total).toBe(25);
    expect(c.tasks[0]).toMatchObject({ id: "lonely", detail: "No predecessor or successor" });
    expect(c.tasks.map((t) => t.detail)).toContain("No successor");
    // One dangling task in 22 is within 5%? No: 1/22 = 4.5% passes.
    const one = clean();
    one.tasks.push(task("x"));
    one.links.push(fs("t1", "x"));
    expect(check(one, "logic")).toMatchObject({ status: "pass", count: 1 });
  });

  it("missing logic: a summary's links count for its subtasks", () => {
    const s = clean();
    s.tasks.push(task("sum", { summary: true }), task("kid", { parent: "sum" }));
    s.links.push(fs("t2", "sum"), fs("sum", "t9"));
    expect(check(s, "logic").count).toBe(0);
  });

  it("leads, lags and link types", () => {
    const s = clean();
    s.links[3] = { ...s.links[3]!, lag: -2 };
    expect(check(s, "leads")).toMatchObject({ status: "fail", count: 1 });
    expect(check(s, "leads").tasks[0]!.detail).toMatch(/2 working days lead on the finish-to-start link/);

    const lags = clean();
    lags.links[1] = { ...lags.links[1]!, lag: 3 };
    expect(check(lags, "lags")).toMatchObject({ status: "pass", count: 1 }); // 1 of 21
    lags.links[2] = { ...lags.links[2]!, lag: 1 };
    expect(check(lags, "lags")).toMatchObject({ status: "fail", count: 2 });

    const types = clean();
    types.links[4] = { ...types.links[4]!, type: "SS" };
    types.links[5] = { ...types.links[5]!, type: "SF" };
    expect(check(types, "rel_types")).toMatchObject({ status: "pass" }); // 19 of 21 = 90.5%
    types.links[6] = { ...types.links[6]!, type: "FF" };
    const c = check(types, "rel_types");
    expect(c.status).toBe("fail");
    expect(c.result).toBe("85.7% finish-to-start");
    expect(c.tasks[0]!.detail).toMatch(/^start-to-finish/);
    expect(c.note).toBe("1 start-to-finish link.");
  });

  it("links into finished tasks are not counted", () => {
    const s = clean();
    for (const t of s.tasks.slice(0, 6)) Object.assign(t, { complete: true, started: true, progress: 100, actualFinish: "2026-12-30" });
    s.links[1] = { ...s.links[1]!, lag: -3 };
    expect(check(s, "leads").count).toBe(0);
  });

  it("hard constraints, high float, negative float and long tasks", () => {
    const s = clean();
    s.tasks[3]!.constraint = "MFO";
    s.tasks[3]!.constraintDate = "2027-02-01";
    s.tasks[4]!.constraint = "SNET"; // soft: fine
    expect(check(s, "hard_constraints")).toMatchObject({ status: "pass", count: 1 });
    s.tasks[5]!.constraint = "MSO";
    const hard = check(s, "hard_constraints");
    expect(hard).toMatchObject({ status: "fail", count: 2 });
    expect(hard.tasks.map((t) => t.detail)).toContain("Must finish on 1 Feb 2027");

    const f = clean();
    f.tasks[2]!.float = 60;
    f.tasks[3]!.float = 45;
    expect(check(f, "high_float")).toMatchObject({ status: "fail", count: 2 });
    expect(check(f, "high_float").tasks[0]).toMatchObject({ id: f.tasks[2]!.id, detail: "60 working days of float" });
    f.tasks[7]!.float = -3;
    expect(check(f, "negative_float")).toMatchObject({ status: "fail", count: 1 });
    expect(check(f, "negative_float").tasks[0]!.detail).toBe("−3 working days of float");

    const d = clean();
    d.tasks[2]!.duration = 45;
    expect(check(d, "high_duration")).toMatchObject({ status: "pass", count: 1 });
    d.tasks[3]!.duration = 90;
    expect(check(d, "high_duration").tasks[0]).toMatchObject({ detail: "90 working days long" });
    expect(check(d, "high_duration").status).toBe("fail");
  });

  it("invalid dates: work left before the status date, actuals after it", () => {
    const s = clean({ statusDate: "2027-01-20" });
    // Everything from t7 on is planned after the status date.
    for (const t of s.tasks.slice(7)) Object.assign(t, { start: "2027-02-01", finish: "2027-02-05" });
    // t1–t3 ran to plan and are finished.
    for (const t of s.tasks.slice(0, 4)) Object.assign(t, { start: "2027-01-04", finish: "2027-01-15", complete: true, started: true, actualStart: "2027-01-04", actualFinish: "2027-01-15" });
    // t4 should have started on the 11th.
    Object.assign(s.tasks[4]!, { start: "2027-01-11", finish: "2027-01-25" });
    // t5 is under way but its finish is in the past.
    Object.assign(s.tasks[5]!, { start: "2027-01-05", finish: "2027-01-12", started: true, progress: 40 });
    // t6 has an actual start in the future.
    Object.assign(s.tasks[6]!, { start: "2027-01-21", finish: "2027-01-29", started: true, actualStart: "2027-01-22" });
    const c = check(s, "invalid_dates");
    expect(c.status).toBe("fail");
    expect(c.count).toBe(3);
    const byId = Object.fromEntries(c.tasks.map((t) => [t.id, t.detail]));
    expect(byId.t4).toBe("Not started, planned start 11 Jan 2027 is before the status date");
    expect(byId.t5).toBe("Not finished, planned finish 12 Jan 2027 is before the status date");
    expect(byId.t6).toBe("Actual start 22 Jan 2027 is after the status date");
  });

  it("resources apply only in a resource-loaded schedule", () => {
    const s = clean({ resourceLoaded: true });
    s.tasks[2]!.hasResources = false;
    const c = check(s, "resources");
    expect(c).toMatchObject({ status: "fail", count: 1, total: 20 });
  });

  it("baseline checks: missed tasks, CPLI and BEI", () => {
    const s = clean({ baselineName: "Baseline", statusDate: "2027-02-01", baselineFinish: "2027-06-25", finishFloatDays: -3, remainingDays: 108 });
    // 10 tasks were due by 1 Feb in the baseline: 8 finished on time, 1 late, 1 not finished.
    for (let i = 1; i <= 10; i++) {
      const t = s.tasks[i]!;
      Object.assign(t, {
        baselineFinish: "2027-01-29",
        start: "2027-01-04",
        finish: "2027-01-29",
        complete: i <= 9,
        started: true,
        actualStart: "2027-01-04",
        actualFinish: i <= 8 ? "2027-01-29" : i === 9 ? "2027-01-31" : null,
        progress: i <= 9 ? 100 : 50,
      });
    }
    for (let i = 11; i <= 20; i++) Object.assign(s.tasks[i]!, { baselineFinish: "2027-05-01", start: "2027-02-01", finish: "2027-05-01" });
    s.tasks[10]!.finish = "2027-02-05";
    const missed = check(s, "missed_tasks");
    expect(missed).toMatchObject({ status: "fail", count: 2, total: 10 });
    expect(missed.tasks[0]).toMatchObject({ id: "t10", detail: "Not finished, baseline finish 29 Jan 2027" });
    expect(missed.tasks[1]).toMatchObject({ id: "t9", detail: "Finished 31 Jan 2027, baseline finish 29 Jan 2027" });

    const bei = check(s, "bei");
    expect(bei).toMatchObject({ status: "fail", result: "0.90", total: 10 });
    expect(bei.tasks.map((t) => t.id)).toEqual(["t10"]);

    const cpli = check(s, "cpli");
    expect(cpli.result).toBe("0.97");
    expect(cpli.status).toBe("pass");
    expect(cpli.note).toMatch(/108 working days to the forecast finish/);
    expect(cpli.note).toMatch(/3 behind the baseline finish/);
    expect(check({ ...s, finishFloatDays: -10 }, "cpli")).toMatchObject({ status: "fail", result: "0.91" });
  });

  it("critical path test result is reported, and not applicable without one", () => {
    const s = clean();
    s.cpTest = { ...s.cpTest!, movedDays: 0, finishAfter: "2027-06-30", pass: false };
    const c = check(s, "critical_path_test");
    expect(c.status).toBe("fail");
    expect(c.note).toBe("A 100-working-day delay on 1.1 Task t1 moved the project finish 0 calendar days (30 Jun 2027 → 30 Jun 2027).");
    expect(check(clean({ cpTest: null }), "critical_path_test").status).toBe("na");
  });

  it("caps the task lists", () => {
    const s = clean();
    for (let i = 0; i < 80; i++) s.tasks.push(task(`loose${i}`));
    const c = runScheduleChecks(s, { sample: 10 }).checks.find((x) => x.id === "logic")!;
    expect(c.count).toBe(80);
    expect(c.tasks).toHaveLength(10);
    expect(c.more).toBe(70);
  });
});

describe("critical path test on the CPM", () => {
  const chain = (over: Partial<Record<string, Partial<CpmTask>>> = {}): CpmTask[] => {
    const ids = ["a", "b", "c", "d"];
    return ids.map((id, i) => ({
      id,
      duration_days: 10,
      links: i ? [{ id: ids[i - 1]!, type: "FS" as const, lag: 0 }] : [],
      ...(over[id] ?? {}),
    }));
  };
  const run = (tasks: CpmTask[]) => {
    const origin = "2027-01-04";
    return criticalPathTest({ tasks, origin }, computeCpmFast(tasks, { origin }), (id) => ({ name: id }));
  };

  it("passes when the delay reaches the finish", () => {
    const r = run(chain())!;
    expect(r.taskId).toBe("a");
    expect(r.pass).toBe(true);
    // 100 working days Monday–Friday: 20 weeks, plus any holidays.
    expect(r.movedDays).toBeGreaterThanOrEqual(140);
  });

  it("fails when a hard constraint pins the last task", () => {
    const tasks = chain();
    // d must finish on its current finish (working day 40 from the origin).
    tasks[3] = { ...tasks[3]!, constraint: { type: "MFO", offset: 40 } };
    const r = run(tasks)!;
    expect(r.pass).toBe(false);
    expect(r.movedDays).toBe(0);
  });

  it("skips finished tasks and returns null when nothing is left to test", () => {
    const tasks = chain();
    const origin = "2027-01-04";
    const results = computeCpmFast(tasks, { origin });
    const r = criticalPathTest({ tasks, origin }, results, (id) => (id === "a" || id === "b" ? null : { name: id }));
    expect(r?.taskId).toBe("c");
    expect(criticalPathTest({ tasks, origin }, results, () => null)).toBeNull();
  });
});

describe("update review", () => {
  it("finish, critical path, float, actuals, progress, durations, links and constraints", () => {
    const before = clean({ statusDate: "2027-01-15" });
    for (const t of before.tasks) t.float = 10;
    for (const t of before.tasks) t.critical = false;
    before.tasks[1]!.actualStart = "2027-01-04";
    before.tasks[1]!.started = true;
    before.tasks[1]!.progress = 50;
    before.tasks[2]!.uid = "7";
    before.links.push(fs("t1", "t5"));

    const after = structuredClone(before);
    after.statusDate = "2027-02-01";
    after.finish = "2027-07-09";
    after.tasks[1]!.actualStart = "2027-01-06"; // rewritten history
    after.tasks[1]!.progress = 30; // went backwards
    after.tasks[3]!.critical = true;
    after.tasks[3]!.float = 0;
    after.tasks[4]!.duration = 12;
    after.tasks[6]!.constraint = "MFO";
    after.tasks[6]!.constraintDate = "2027-03-01";
    // t2 came back from Replace with a new id but the same task ID from the file.
    after.tasks[2]!.id = "t2-new";
    after.links = after.links.map((l) => ({
      ...l,
      pred: l.pred === "t2" ? "t2-new" : l.pred,
      succ: l.succ === "t2" ? "t2-new" : l.succ,
    }));
    after.links = after.links.filter((l) => !(l.pred === "t1" && l.succ === "t5"));
    after.links.push(fs("t4", "t8", { type: "SS", lag: 2 }));
    after.links[6] = { ...after.links[6]!, lag: 3 };

    const r = reviewUpdate(before, after);
    expect(r.finishShiftDays).toBe(9);
    expect(r.statusDateBefore).toBe("2027-01-15");
    expect(r.statusDateAfter).toBe("2027-02-01");
    expect(r.becameCritical.map((t) => t.id)).toEqual(["t3"]);
    expect(r.floatEroded).toEqual([{ id: "t3", name: "Task t3", wbs: "1.3", before: 10, after: 0 }]);
    expect(r.actualsChanged).toEqual([
      { id: "t1", name: "Task t1", wbs: "1.1", field: "start", before: "2027-01-04", after: "2027-01-06" },
    ]);
    expect(r.progressBack).toEqual([{ id: "t1", name: "Task t1", wbs: "1.1", before: 50, after: 30 }]);
    expect(r.durationChanged).toEqual([{ id: "t4", name: "Task t4", wbs: "1.4", before: 5, after: 12 }]);
    expect(r.constraints).toMatchObject({ added: 1, removed: 0, changed: 0 });
    expect(r.constraints.items[0]).toMatchObject({ id: "t6", before: null, after: "Must finish on 2027-03-01" });
    // The re-created task t2 pairs by its task ID, so its links are unchanged.
    expect(r.links).toMatchObject({ added: 1, removed: 1, changed: 1 });
    expect(r.links.items.map((i) => i.what).sort()).toEqual(["FS → FS +3d", "added SS +2d", "removed FS"]);
    expect(r.links.items.find((i) => i.what === "removed FS")).toMatchObject({ pred: "1.1 Task t1", succ: "1.5 Task t5" });
    expect(r.checksBefore).toHaveLength(14);
    expect(r.checks.checks).toHaveLength(14);
  });

  it("the first import into an empty project has checks but nothing to compare", () => {
    const r = reviewUpdate(null, clean());
    expect(r.checksBefore).toBeNull();
    expect(r.becameCriticalCount).toBe(0);
    expect(passedBefore(r)).toBeNull();
    expect(checkMovement(r)).toEqual({ fixed: [], broke: [] });
  });

  it("names the checks that an update broke or fixed", () => {
    const before = clean();
    before.tasks[3]!.duration = 90;
    before.tasks[4]!.duration = 90;
    const after = clean();
    after.tasks.push(task("lonely"), task("lonely2"));
    const r = reviewUpdate(before, after);
    expect(checkMovement(r)).toEqual({ fixed: ["Long tasks"], broke: ["Missing logic"] });
    expect(passedBefore(r)).toEqual({ passed: 9, applicable: 10 });
  });

  it("caps stored lists and task samples", () => {
    const before = clean();
    const after = structuredClone(before);
    for (const t of after.tasks) t.duration += 3;
    after.tasks.push(...Array.from({ length: 30 }, (_, i) => task(`n${i}`)));
    const r = reviewUpdate(before, after);
    expect(r.durationChangedCount).toBe(20);
    expect(r.durationChanged).toHaveLength(15);
    const logic = r.checks.checks.find((c) => c.id === "logic")!;
    expect(logic.count).toBe(30);
    expect(logic.tasks).toHaveLength(10);
  });
});
