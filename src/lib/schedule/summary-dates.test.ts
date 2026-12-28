import { describe, expect, it } from "vitest";

import { projectRowDates } from "@/lib/schedule/progress";
import { withSummaryDates } from "@/lib/schedule/summary-dates";
import { rollupTasks, isoToDay } from "@/modules/schedule/gantt-model";
import type { Task } from "@/modules/tasks/store";

const t = (id: string, parent_id: string | null, start_date: string | null, end_date: string | null, more: Partial<Task> = {}) =>
  ({ id, parent_id, start_date, end_date, status: "todo", progress: 0, deleted_at: null, ...more }) as Task;

/** The task under two summaries was shortened from the 5th to the 3rd. */
const shortened = (more: Partial<Task> = {}) => [
  t("phase", null, "2027-02-01", "2027-03-05"),
  t("structure", "phase", "2027-02-01", "2027-03-05", more),
  t("dig", "structure", "2027-02-01", "2027-02-12"),
  t("frame", "structure", "2027-02-22", "2027-03-03"),
];
const ends = (list: Task[]) => Object.fromEntries(list.map((x) => [x.id, x.end_date]));

describe("summary dates follow their tasks", () => {
  it("comes back with a shortened task, through every level", () => {
    const list = shortened();
    expect(ends(withSummaryDates(list))).toMatchObject({ phase: "2027-03-03", structure: "2027-03-03" });
    const rolled = rollupTasks(list);
    for (const id of ["phase", "structure"]) {
      expect(rolled.get(id)!.span).toEqual({ start: isoToDay("2027-02-01"), end: isoToDay("2027-03-03") });
    }
    expect(projectRowDates({ start_date: null, end_date: null }, list).end_date).toBe("2027-03-03");
  });

  it("keeps a manual summary's own dates", () => {
    const list = shortened({ schedule_mode: "manual" });
    expect(withSummaryDates(list)).toBe(list);
    expect(rollupTasks(list).get("structure")!.span!.end).toBe(isoToDay("2027-03-05"));
  });

  it("does not count inactive tasks unless there is nothing else", () => {
    const list = [...shortened(), t("off", "structure", "2027-03-08", "2027-03-12", { inactive: true })];
    expect(ends(withSummaryDates(list)).structure).toBe("2027-03-03");
    expect(rollupTasks(list).get("structure")!.span!.end).toBe(isoToDay("2027-03-03"));
    const only = [t("s", null, null, null), t("off", "s", "2027-03-08", "2027-03-12", { inactive: true })];
    expect(ends(withSummaryDates(only)).s).toBe("2027-03-12");
    expect(rollupTasks(only).get("s")!.span!.end).toBe(isoToDay("2027-03-12"));
  });

  it("keeps stored dates when no task under it has any, and survives a loop", () => {
    const list = [t("s", null, "2027-01-04", "2027-01-08"), t("a", "s", null, null)];
    expect(withSummaryDates(list)).toBe(list);
    expect(rollupTasks(list).get("s")!.span!.end).toBe(isoToDay("2027-01-08"));
    const loop = [t("a", "b", "2027-01-04", "2027-01-08"), t("b", "a", "2027-01-04", "2027-01-08")];
    expect(withSummaryDates(loop)).toHaveLength(2);
  });
});
