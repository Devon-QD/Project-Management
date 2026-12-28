/**
 * Microsoft Project's critical path rules the app follows since 1.57:
 * finished and started work, dates set by hand, "must" dates and links on
 * summaries. The `slack9` case is Project's own saved answer for MPXJ's
 * sample `slack9.mpp`.
 */
import { describe, expect, it } from "vitest";

import { computeCpm, type CpmResult } from "@/lib/schedule/cpm";
import { scheduleCpmInput, type CpmSourceTask } from "@/lib/schedule/cpm-inputs";
import type { WorkCalendar } from "@/lib/working-days";

const week: WorkCalendar = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };

type Extra = Partial<CpmSourceTask>;
function row(id: string, start: string, end: string, preds: (string | [string, "FS" | "SS" | "FF" | "SF"])[] = [], extra: Extra = {}): CpmSourceTask {
  return {
    id,
    status: "todo",
    start_date: start,
    end_date: end,
    constraint_type: null,
    constraint_date: null,
    schedule_mode: "auto",
    dependencies: preds.map((p) => ({
      depends_on_task_id: typeof p === "string" ? p : p[0],
      type: typeof p === "string" ? "FS" : p[1],
      lag_days: 0,
    })) as CpmSourceTask["dependencies"],
    ...extra,
  };
}

function run(rows: CpmSourceTask[], opts?: { logicOnly?: boolean }): Map<string, CpmResult> {
  const input = scheduleCpmInput(rows, { calendarFor: () => week, hoursPerDayFor: () => 8, lagHoursPerDay: 8 }, opts);
  return new Map(computeCpm(input.tasks, input).map((r) => [r.id, r]));
}
const critical = (m: Map<string, CpmResult>) => [...m.values()].filter((r) => r.critical).map((r) => r.id);

describe("Project's critical path rules (1.57)", () => {
  it("finished tasks are never critical and have no float", () => {
    const got = run([
      row("A", "2027-03-01", "2027-03-05", [], { progress: 100, status: "done" }),
      row("B", "2027-03-08", "2027-03-12", ["A"]),
    ]);
    expect(got.get("A")).toMatchObject({ critical: false, slack: 0, freeFloat: 0 });
    expect(got.get("B")!.critical).toBe(true);
  });

  it("a started task counts from its actual start", () => {
    // Its predecessor would have let it start on 1 March; it started on the 8th.
    const got = run([
      row("A", "2027-03-01", "2027-03-01"),
      row("B", "2027-03-08", "2027-03-12", ["A"], { progress: 20, actual_start: "2027-03-08" }),
    ]);
    expect(got.get("B")).toMatchObject({ es: 5, ef: 10, critical: true });
    expect(got.get("A")!.slack).toBe(4);
  });

  it("a manual task sits on its own date, so the path leads to the finish shown", () => {
    const rows = [
      row("long", "2027-03-01", "2027-03-12", [], { schedule_mode: "manual" }),
      row("late", "2027-04-05", "2027-04-09", [], { schedule_mode: null }),
    ];
    expect(critical(run(rows))).toEqual(["late"]);
    // "What if it slipped" lets links place them.
    expect(critical(run(rows, { logicOnly: true }))).toEqual(["long"]);
  });

  it("a milestone on the day its predecessor finishes does not break the link", () => {
    const got = run([
      row("A", "2027-03-01", "2027-03-05", [], { schedule_mode: "manual" }),
      row("M", "2027-03-05", "2027-03-05", ["A"], { schedule_mode: "manual", milestone: true }),
    ]);
    expect(got.get("A")!.slack).toBe(0);
    expect(got.get("M")).toMatchObject({ es: 5, slack: 0, critical: true });
  });

  it("must start on and must finish on leave no spare time", () => {
    const got = run([
      row("work", "2027-03-01", "2027-03-31"),
      row("mfo", "2027-03-03", "2027-03-05", [], { constraint_type: "MFO", constraint_date: "2027-03-05" }),
      row("mso", "2027-03-08", "2027-03-09", [], { constraint_type: "MSO", constraint_date: "2027-03-08" }),
    ]);
    expect(got.get("mfo")).toMatchObject({ slack: 0, critical: true });
    expect(got.get("mso")).toMatchObject({ slack: 0, critical: true });
  });

  it("a link to or from a summary holds the tasks under it", () => {
    const got = run([
      row("A", "2027-03-01", "2027-03-05"),
      row("S", "2027-03-08", "2027-03-19", ["A"]),
      row("s1", "2027-03-08", "2027-03-19", [], { parent_id: "S" }),
      row("s2", "2027-03-08", "2027-03-10", [], { parent_id: "S" }),
      row("B", "2027-03-22", "2027-03-26", ["S"]),
      row("other", "2027-03-01", "2027-03-02"),
    ]);
    expect(critical(got)).toEqual(["A", "S", "s1", "B"]);
    expect(got.get("s2")).toMatchObject({ es: 5, slack: 7, freeFloat: 7 });
    expect(got.get("S")).toMatchObject({ es: 5, ef: 15, slack: 0 });
    expect(got.get("A")!.freeFloat).toBe(0);
    expect(got.get("other")!.critical).toBe(false);
  });

  it("a summary is critical only through an unfinished task under it", () => {
    const got = run([
      row("S", "2027-03-01", "2027-03-05"),
      row("s1", "2027-03-01", "2027-03-05", [], { parent_id: "S", status: "done", progress: 100 }),
      row("B", "2027-03-08", "2027-03-12", ["s1"]),
    ]);
    expect(critical(got)).toEqual(["B"]);
  });

  it("without a calendar, a weekend between linked tasks is not float", () => {
    const rows = [
      row("A", "2027-03-01", "2027-03-05", [], { schedule_mode: "manual" }),
      row("B", "2027-03-08", "2027-03-12", ["A"], { schedule_mode: "manual" }),
    ];
    const input = scheduleCpmInput(rows, { calendarFor: () => null });
    const got = new Map(computeCpm(input.tasks, input).map((r) => [r.id, r]));
    expect(got.get("A")).toMatchObject({ es: 0, ef: 5, slack: 0, critical: true });
    expect(got.get("B")).toMatchObject({ es: 5, ef: 10, slack: 0, critical: true });
  });

  it("gives Project's own answer for slack9.mpp", () => {
    const d = (n: number) => `2006-${n < 100 ? "04" : "05"}-${String(n % 100).padStart(2, "0")}`;
    const t = (id: string, a: number, b: number, preds: string[] = [], extra: Extra = {}) => row(id, d(a), d(b), preds, extra);
    const mfo = (date: string, end: string): Extra => ({ milestone: true, constraint_type: "MFO", constraint_date: date, end_date: end });
    const got = run([
      t("1", 17, 17),
      t("2", 18, 24, ["1"]),
      t("3", 18, 24, ["1"]),
      t("4", 25, 101, ["2"]),
      t("7", 17, 21),
      t("8", 24, 28, ["7"]),
      t("9", 101, 105, ["8"]),
      t("10", 24, 28, ["7"]),
      t("11", 104, 104, ["10", "9"], mfo("2006-05-04", "2006-05-04")),
      t("12", 17, 21),
      t("13", 24, 28, ["12"]),
      t("14", 101, 105, ["13"], { constraint_type: "MFO", constraint_date: "2006-05-05" }),
      t("15", 24, 28, ["12"]),
      t("16", 108, 108, ["14", "15"], mfo("2006-05-08", "2006-05-08")),
    ]);
    expect(critical(got)).toEqual(["7", "8", "9", "11", "12", "13", "14", "16"]);
    const slack = Object.fromEntries([...got].map(([id, r]) => [id, r.slack]));
    expect(slack).toMatchObject({ 1: 5, 2: 5, 3: 10, 4: 5, 7: -1, 8: -1, 9: -1, 10: 4, 12: 0, 13: 0, 14: 0, 15: 6 });
  });
});
