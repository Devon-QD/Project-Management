import { describe, expect, it } from "vitest";

import { planUpdateProject, type UpdateTaskInput } from "@/lib/schedule/update-project";

/** Monday to Friday. */
const weekdays = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return d !== 0 && d !== 6;
};

const task = (over: Partial<UpdateTaskInput> & { id: string }): UpdateTaskInput => ({
  title: over.id,
  start: "2027-02-01",
  finish: "2027-02-12",
  progress: 0,
  status: "todo",
  actualStart: null,
  actualFinish: null,
  auto: false,
  summary: false,
  milestone: false,
  locked: false,
  segments: null,
  constraintType: null,
  constraintDate: null,
  ...over,
});

// Status date: Friday 5 Feb 2027, the end of the first week.
const STATUS = "2027-02-05";

describe("Update Project: work complete through the status date", () => {
  it("sets the planned share of working days, 0–100%", () => {
    const plan = planUpdateProject(
      [
        task({ id: "half" }), // 10 working days, 5 done by Friday
        task({ id: "done", start: "2027-01-25", finish: "2027-02-03" }),
        task({ id: "later", start: "2027-02-08" }),
        task({ id: "ahead", progress: 80, status: "in_progress", actualStart: "2027-02-01" }),
        task({ id: "ms", start: "2027-02-04", finish: "2027-02-04", milestone: true }),
        task({ id: "sum", summary: true }),
        task({ id: "cancelled", status: "cancelled" }),
      ],
      () => weekdays,
      { statusDate: STATUS, mode: "complete", complete: "proportional" }
    );
    expect(plan.changes.map((c) => [c.taskId, c.progress?.to, c.status, c.actualStart, c.actualFinish ?? null])).toEqual([
      ["half", 50, "in_progress", "2027-02-01", null],
      ["done", 100, "done", "2027-01-25", "2027-02-03"],
      ["ms", 100, "done", "2027-02-04", "2027-02-04"],
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it("only completes finished work with 0% or 100%, and keeps an actual start already recorded", () => {
    const plan = planUpdateProject(
      [
        task({ id: "half" }),
        task({ id: "done", start: "2027-01-25", finish: "2027-02-03", progress: 40, actualStart: "2027-01-26" }),
      ],
      () => weekdays,
      { statusDate: STATUS, mode: "complete", complete: "binary" }
    );
    expect(plan.changes).toEqual([
      expect.objectContaining({ taskId: "done", progress: { from: 40, to: 100 }, actualStart: "2027-01-26", actualFinish: "2027-02-03" }),
    ]);
  });

  it("counts working days on the task's own pieces", () => {
    // Split: 1–3 Feb, then 8–12 Feb. By Friday 5 Feb: 3 of 8 working days.
    const plan = planUpdateProject(
      [task({ id: "split", segments: [{ start: "2027-02-01", finish: "2027-02-03" }, { start: "2027-02-08", finish: "2027-02-12" }] })],
      () => weekdays,
      { statusDate: STATUS, mode: "complete", complete: "proportional" }
    );
    expect(plan.changes[0]!.progress).toEqual({ from: 0, to: 38 });
  });
});

describe("Update Project: unfinished work after the status date", () => {
  it("splits a manual task that is behind and moves one that hasn't started", () => {
    const plan = planUpdateProject(
      [
        // 10 days from 1 Feb, 20% done (2 days) but 5 were due: 8 days left from Mon 8 Feb.
        task({ id: "behind", progress: 20, status: "in_progress", actualStart: "2027-02-01" }),
        // Should have started on 3 Feb.
        task({ id: "late", start: "2027-02-03", finish: "2027-02-09" }),
        task({ id: "on-track", progress: 50, status: "in_progress", actualStart: "2027-02-01" }),
        task({ id: "future", start: "2027-02-10" }),
      ],
      () => weekdays,
      { statusDate: STATUS, mode: "reschedule" }
    );
    expect(plan.changes.map((c) => [c.taskId, c.dates])).toEqual([
      [
        "behind",
        {
          start: "2027-02-01",
          finish: "2027-02-17",
          segments: [
            expect.objectContaining({ start: "2027-02-01", finish: "2027-02-02" }),
            expect.objectContaining({ start: "2027-02-08", finish: "2027-02-17" }),
          ],
        },
      ],
      ["late", { start: "2027-02-08", finish: "2027-02-12", segments: [] }],
    ]);
    expect(plan.skipped).toEqual([]);
  });

  it("gives an automatic task that hasn't started a Start no earlier than", () => {
    const plan = planUpdateProject(
      [
        task({ id: "auto-late", auto: true, start: "2027-02-03" }),
        task({ id: "auto-going", auto: true, progress: 10, status: "in_progress", actualStart: "2027-02-01" }),
        task({ id: "auto-pinned", auto: true, constraintType: "MSO", constraintDate: "2027-02-03" }),
        task({ id: "auto-held", auto: true, constraintType: "SNET", constraintDate: "2027-02-10" }),
      ],
      () => weekdays,
      { statusDate: STATUS, mode: "reschedule" }
    );
    expect(plan.changes.map((c) => [c.taskId, c.constraint])).toEqual([["auto-late", { type: "SNET", date: "2027-02-08" }]]);
    expect(plan.skipped.map((s) => s.taskId)).toEqual(["auto-pinned"]);
  });

  it("leaves locked dates, and a start with no % complete, for a person to decide", () => {
    const plan = planUpdateProject(
      [
        task({ id: "locked", locked: true, start: "2027-02-03" }),
        task({ id: "no-pct", status: "in_progress", actualStart: "2027-02-01" }),
      ],
      () => weekdays,
      { statusDate: STATUS, mode: "reschedule" }
    );
    expect(plan.changes).toEqual([]);
    expect(plan.skipped.map((s) => [s.taskId, s.why])).toEqual([
      ["locked", "Its dates are locked."],
      ["no-pct", "It has started but has no % complete: give it one first."],
    ]);
  });
});
