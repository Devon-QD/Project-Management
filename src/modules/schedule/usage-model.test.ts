import { describe, expect, it } from "vitest";

import { spreadPeriodEdit } from "@/lib/schedule/timephased";
import type { UsageData } from "@/modules/schedule/usage-actions";
import {
  computeUsage,
  usageColumns,
  usageRange,
  usageRows,
  UsageCells,
  type UsageTask,
} from "@/modules/schedule/usage-model";
import { usageCsv, usageTable, usageXlsx } from "@/modules/schedule/usage-export";
import { unzipSync, strFromU8 } from "fflate";

// March 2027: Monday the 1st, 8th, 15th.
const MON_FRI = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };

function task(id: string, start: string | null, end: string | null, extra: Partial<UsageTask> = {}): UsageTask {
  return {
    id,
    title: id.toUpperCase(),
    parent_id: null,
    start_date: start,
    end_date: end,
    calendar_id: null,
    project_id: "p1",
    wbs_code: null,
    ...extra,
  } as UsageTask;
}

const TASKS: UsageTask[] = [
  task("phase", "2027-03-01", "2027-03-12", { wbs_code: "1" }),
  task("t1", "2027-03-01", "2027-03-12", { parent_id: "phase", wbs_code: "1.1" }),
  task("t2", "2027-03-01", "2027-03-02", { parent_id: "phase", wbs_code: "1.2" }),
];

function data(over: Partial<UsageData> = {}): UsageData {
  return {
    statusDate: "2027-03-03",
    canEdit: true,
    calendars: [{ id: "cal", is_project_calendar: true, hours_per_day: 8, calendar: MON_FRI }],
    resources: [
      { id: "ann", name: "Ann", type: "work", calendar_id: null, max_units: 1, user_id: null },
      { id: "bob", name: "Bob", type: "work", calendar_id: null, max_units: 1, user_id: null },
      { id: "steel", name: "Steel", type: "material", calendar_id: null, max_units: null, user_id: null },
    ],
    rates: [
      { resource_id: "ann", effective_from: null, standard_rate: 50, overtime_rate: null },
      { resource_id: "bob", effective_from: null, standard_rate: 40, overtime_rate: null },
    ],
    assignments: [
      { id: "a1", task_id: "t1", resource_id: "ann", units: 1, work_hours: 80, contour: "flat", days: null },
      { id: "a2", task_id: "t1", resource_id: "bob", units: 0.5, work_hours: 40, contour: "flat", days: null },
      { id: "a3", task_id: "t2", resource_id: "ann", units: 1, work_hours: 16, contour: "flat", days: null },
      { id: "m1", task_id: "t1", resource_id: "steel", units: 5, work_hours: null, contour: "flat", days: null },
    ],
    actuals: [],
    ...over,
  };
}

describe("usage columns", () => {
  it("follows the zoom: days, Monday weeks, months", () => {
    const days = usageColumns("2027-03-01", "2027-03-03", "day");
    expect(days.map((c) => c.key)).toEqual(["2027-03-01", "2027-03-02", "2027-03-03"]);
    expect(days[0]).toMatchObject({ label: "Mo 1", title: "Mo 1 Mar 2027" });
    const weeks = usageColumns("2027-03-03", "2027-03-15", "week");
    expect(weeks.map((c) => c.key)).toEqual(["2027-03-01", "2027-03-08", "2027-03-15"]);
    expect(weeks[0]!.days).toHaveLength(7);
    const months = usageColumns("2027-02-20", "2027-03-02", "month");
    expect(months.map((c) => c.key)).toEqual(["2027-02", "2027-03"]);
    expect(months[0]!.days).toHaveLength(28);
  });
});

describe("usage model", () => {
  it("shows the hours and cost the engine spreads, by week", () => {
    const calc = computeUsage({ tasks: TASKS, data: data() });
    expect(calc.byAssignment.has("m1")).toBe(false);
    const a1 = calc.byAssignment.get("a1")!;
    expect(a1.work).toBe(80);
    expect(a1.cost).toBe(4000);
    const cells = new UsageCells(calc, "week");
    const rows = usageRows({ mode: "task", tasks: TASKS, data: data() });
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(cells.cell(row("a:a1"), "2027-03-01").hours).toBe(40);
    expect(cells.cell(row("a:a2"), "2027-03-08").hours).toBe(20);
    // The phase adds everything below it.
    expect(cells.totals(row("t:phase"))).toEqual({ hours: 136, cost: 4000 + 1600 + 800 });
    expect(cells.cell(row("t:phase"), "2027-03-01").hours).toBe(40 + 20 + 16);
  });

  it("marks over-allocated days in red only for the resource that is over", () => {
    const calc = computeUsage({ tasks: TASKS, data: data() });
    expect(calc.over.has("ann|2027-03-01")).toBe(true);
    expect(calc.over.has("ann|2027-03-03")).toBe(false);
    expect([...calc.over].some((k) => k.startsWith("bob|"))).toBe(false);
    const rows = usageRows({ mode: "resource", tasks: TASKS, data: data() });
    const cells = new UsageCells(calc, "day");
    const ann = rows.find((r) => r.id === "r:ann")!;
    expect(cells.cell(ann, "2027-03-01")).toMatchObject({ hours: 16, over: true });
    expect(cells.cell(ann, "2027-03-03")).toMatchObject({ hours: 8, over: false });
  });

  it("lists resources with their tasks, and tasks with their resources", () => {
    expect(usageRows({ mode: "resource", tasks: TASKS, data: data() }).map((r) => [r.id, r.depth])).toEqual([
      ["r:ann", 0],
      ["ra:a1", 1],
      ["ra:a3", 1],
      ["r:bob", 0],
      ["ra:a2", 1],
    ]);
    const taskRows = usageRows({ mode: "task", tasks: TASKS, data: data() });
    expect(taskRows.map((r) => r.id)).toEqual(["t:phase", "t:t1", "a:a1", "a:a2", "t:t2", "a:a3"]);
    expect(taskRows.find((r) => r.id === "t:phase")).toMatchObject({ summary: true, depth: 0 });
    expect(taskRows.find((r) => r.id === "a:a1")).toMatchObject({ label: "Ann", depth: 2 });
  });

  it("a week cell typed up spreads over its working days and raises work and cost", () => {
    const base = computeUsage({ tasks: TASKS, data: data() });
    const a1 = base.byAssignment.get("a1")!;
    const week = usageColumns("2027-03-01", "2027-03-07", "week")[0]!;
    const edits = spreadPeriodEdit(
      week.days.map((d) => ({
        date: d,
        hours: a1.spread.days.find((x) => x.date === d)?.hours ?? 0,
        working: a1.works(d),
      })),
      50
    );
    expect([...edits.values()].reduce((s, h) => s + h, 0)).toBe(50);
    const calc = computeUsage({ tasks: TASKS, data: data(), pending: new Map([["a1", edits]]) });
    const after = calc.byAssignment.get("a1")!;
    expect(after.work).toBe(90);
    expect(after.cost).toBe(4500);
    const days = after.spread.days.filter((d) => d.date <= "2027-03-07").map((d) => d.hours);
    expect(days).toEqual([10, 10, 10, 10, 10]);
    expect(after.spread.days.filter((d) => d.date >= "2027-03-08").every((d) => d.hours === 8)).toBe(true);
    expect(after.typing.size).toBe(5);
  });

  it("a back-loaded contour puts more hours in the second week", () => {
    const d = data();
    d.assignments[0] = { ...d.assignments[0]!, contour: "back_loaded" };
    const calc = computeUsage({ tasks: TASKS, data: d });
    const cells = new UsageCells(calc, "week");
    const row = usageRows({ mode: "task", tasks: TASKS, data: d }).find((r) => r.id === "a:a1")!;
    const first = cells.cell(row, "2027-03-01").hours;
    const second = cells.cell(row, "2027-03-08").hours;
    expect(first + second).toBeCloseTo(80, 6);
    expect(second).toBeGreaterThan(first * 2);
    expect(calc.byAssignment.get("a1")!.cost).toBeCloseTo(4000, 6);
  });

  it("hours typed past the finish move it, and other resources keep their days", () => {
    const pending = new Map([["a1", new Map([["2027-03-15", 8]])]]);
    const calc = computeUsage({ tasks: TASKS, data: data(), pending });
    expect(calc.finishMoves.get("t1")).toBe("2027-03-15");
    expect(calc.byAssignment.get("a1")!.work).toBe(88);
    const a2 = calc.byAssignment.get("a2")!;
    expect(a2.work).toBe(40);
    expect(a2.spread.days.find((d) => d.date === "2027-03-15")?.hours).toBe(0);
    expect(usageRange(calc)).toEqual({ from: "2027-03-01", to: "2027-03-15" });
  });

  it("puts approved timesheet hours on the resource with that name", () => {
    const calc = computeUsage({
      tasks: TASKS,
      data: data({
        actuals: [
          { task_id: "t1", date: "2027-03-01", hours: 6, overtime_hours: 1, name: "ann " },
          { task_id: "t1", date: "2027-03-02", hours: 3, overtime_hours: 0, name: "Someone else" },
        ],
      }),
    });
    expect(calc.actualByAssignment.get("a1")?.get("2027-03-01")).toBe(7);
    expect(calc.actualByTask.get("t1")?.get("2027-03-02")).toBe(3);
    const rows = usageRows({ mode: "task", tasks: TASKS, data: data() });
    const cells = new UsageCells(calc, "week");
    expect(cells.cell(rows.find((r) => r.id === "a:a1")!, "2027-03-01").actual).toBe(7);
    // The task row counts every approved hour on it.
    expect(cells.cell(rows.find((r) => r.id === "t:t1")!, "2027-03-01").actual).toBe(10);
  });
});

describe("usage export", () => {
  const calc = computeUsage({ tasks: TASKS, data: data() });
  const rows = usageRows({ mode: "task", tasks: TASKS, data: data() });
  const columns = usageColumns("2027-03-01", "2027-03-12", "week");
  const table = usageTable({ rows, columns, cells: new UsageCells(calc, "week") });

  it("has one line per row with work, cost and hours per column", () => {
    expect(table.header).toEqual(["Name", "Type", "Under", "Work (h)", "Cost", "Week of 1 Mar 2027", "Week of 8 Mar 2027"]);
    expect(table.rows[0]).toEqual(["PHASE", "Task", "", 136, 6400, 76, 60]);
    expect(table.rows[2]).toEqual(["    Ann", "Assignment", "", 80, 4000, 40, 40]);
  });

  it("writes CSV that Excel opens", () => {
    const csv = usageCsv(table);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain("\r\nPHASE,Task,,136,6400,76,60\r\n");
  });

  it("writes an .xlsx with numbers as numbers", () => {
    const files = unzipSync(usageXlsx(table, "Usage"));
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="D2"><v>136</v></c>');
    expect(sheet).toContain("Week of 1 Mar 2027");
    expect(strFromU8(files["xl/workbook.xml"]!)).toContain('name="Usage"');
  });
});

describe("usage overtime (release D)", () => {
  /** Ann plans 16 of her 80 hours on T1 as overtime (1.6 h a day over 10 days). */
  function withOvertime(cap: number | null = null): UsageData {
    const d = data();
    d.assignments[0] = { ...d.assignments[0]!, overtime_hours: 16 };
    d.resources[0] = { ...d.resources[0]!, max_overtime_week: cap };
    return d;
  }

  it("adds an Overtime row under each assignment when asked", () => {
    const d = withOvertime();
    expect(usageRows({ mode: "task", tasks: TASKS, data: d }).some((r) => r.kind === "overtime")).toBe(false);
    const rows = usageRows({ mode: "task", tasks: TASKS, data: d, overtime: true });
    expect(rows.map((r) => r.id)).toEqual(["t:phase", "t:t1", "a:a1", "o:a1", "a:a2", "o:a2", "t:t2", "a:a3", "o:a3"]);
    expect(rows.find((r) => r.id === "o:a1")).toMatchObject({ label: "Overtime", depth: 3, assignmentId: "a1" });
    const byResource = usageRows({ mode: "resource", tasks: TASKS, data: d, overtime: true });
    expect(byResource.find((r) => r.id === "ro:a1")).toMatchObject({ kind: "overtime", depth: 2 });
  });

  it("shows overtime hours and their cost at 1.5 × the standard rate when no overtime rate is set", () => {
    const d = withOvertime();
    const calc = computeUsage({ tasks: TASKS, data: d });
    expect(calc.anyOvertime).toBe(true);
    const a1 = calc.byAssignment.get("a1")!;
    expect(a1.work).toBeCloseTo(80, 6);
    expect(a1.overtime).toBeCloseTo(16, 6);
    expect(a1.overtimeCost).toBeCloseTo(16 * 75, 6);
    expect(a1.cost).toBeCloseTo(64 * 50 + 16 * 75, 6);
    const rows = usageRows({ mode: "task", tasks: TASKS, data: d, overtime: true });
    const cells = new UsageCells(calc, "week");
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(cells.totals(row("o:a1")).hours).toBeCloseTo(16, 6);
    expect(cells.totals(row("o:a1")).cost).toBeCloseTo(1200, 6);
    expect(cells.cell(row("o:a1"), "2027-03-01").hours).toBeCloseTo(8, 6);
    // The assignment row shows each day's total, overtime included.
    expect(cells.cell(row("a:a1"), "2027-03-01").hours).toBeCloseTo(40, 6);
    // The task row is not counted twice.
    expect(cells.totals(row("t:t1")).hours).toBeCloseTo(120, 6);
    // Without overtime nothing says there is any.
    expect(computeUsage({ tasks: TASKS, data: data() }).anyOvertime).toBe(false);
  });

  it("marks a week over the overtime cap with the reason", () => {
    const d = withOvertime(5);
    const calc = computeUsage({ tasks: TASKS, data: d });
    expect(calc.overtimeCap.get("ann|2027-03-03")).toBe("Overtime cap 5 h/week: 8 h planned");
    expect(calc.over.has("ann|2027-03-03")).toBe(true);
    const rows = usageRows({ mode: "task", tasks: TASKS, data: d, overtime: true });
    const cells = new UsageCells(calc, "day");
    expect(cells.cell(rows.find((r) => r.id === "o:a1")!, "2027-03-03")).toMatchObject({
      over: true,
      overReason: "Overtime cap 5 h/week: 8 h planned",
    });
    // Under the cap: nothing over for overtime.
    expect(computeUsage({ tasks: TASKS, data: withOvertime(10) }).overtimeCap.size).toBe(0);
  });

  it("hours typed on an assignment row are the day's total; the day keeps its overtime", () => {
    const pending = new Map([["a1", new Map([["2027-03-03", 10]])]]);
    const calc = computeUsage({ tasks: TASKS, data: withOvertime(), pending });
    const a1 = calc.byAssignment.get("a1")!;
    const day = a1.spread.days.find((x) => x.date === "2027-03-03")!;
    expect(day.hours + day.overtime).toBeCloseTo(10, 6);
    expect(day.overtime).toBeCloseTo(1.6, 6);
    expect(a1.overtime).toBeCloseTo(16, 6);
    expect(a1.work).toBeCloseTo(82, 6);
  });

  it("exports the Overtime rows", () => {
    const d = withOvertime();
    const calc = computeUsage({ tasks: TASKS, data: d });
    const rows = usageRows({ mode: "task", tasks: TASKS, data: d, overtime: true });
    const table = usageTable({
      rows,
      columns: usageColumns("2027-03-01", "2027-03-12", "week"),
      cells: new UsageCells(calc, "week"),
    });
    expect(table.rows[3]).toEqual(["      Overtime", "Overtime", "", 16, 1200, 8, 8]);
  });
});

describe("usage typing reuses the calculation with nothing typed (Orion audit)", () => {
  // A bigger plan: 60 tasks over three months, five people (one with an
  // overtime cap, one on a 7-day calendar), some overtime.
  function bigPlan(): { tasks: UsageTask[]; data: UsageData } {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const day = (n: number) => {
      const d = new Date(Date.UTC(2027, 2, 1 + n));
      return d.toISOString().slice(0, 10);
    };
    const tasks: UsageTask[] = [task("root", day(0), day(90), { wbs_code: "1" })];
    for (let i = 0; i < 60; i++) {
      const s = Math.floor(rnd() * 70);
      tasks.push(task(`t${i}`, day(s), day(s + 1 + Math.floor(rnd() * 14)), { parent_id: "root", calendar_id: i % 7 === 0 ? "seven" : null }));
    }
    const people = ["ann", "bob", "cat", "dan", "eve"];
    const d = data({
      calendars: [
        { id: "cal", is_project_calendar: true, hours_per_day: 8, calendar: MON_FRI },
        { id: "seven", is_project_calendar: false, hours_per_day: 8, calendar: { weekdays: [true, true, true, true, true, true, true], exceptions: [] } },
      ],
      resources: people.map((id, i) => ({
        id,
        name: id.toUpperCase(),
        type: "work" as const,
        calendar_id: i === 4 ? "seven" : null,
        max_units: i === 1 ? 0.5 : 1,
        user_id: null,
        max_overtime_week: i === 2 ? 4 : null,
      })),
      rates: people.map((id, i) => ({ resource_id: id, effective_from: null, standard_rate: 40 + i * 10, overtime_rate: i === 0 ? 90 : null })),
      assignments: [],
    });
    let n = 0;
    for (const t of tasks.slice(1)) {
      for (const p of people) {
        if (rnd() < 0.35) {
          d.assignments.push({
            id: `a${n++}`,
            task_id: t.id,
            resource_id: p,
            units: rnd() < 0.5 ? 1 : 0.5,
            work_hours: 8 + Math.floor(rnd() * 80),
            contour: rnd() < 0.2 ? "back_loaded" : "flat",
            days: null,
            overtime_hours: rnd() < 0.15 ? 6 : null,
          });
        }
      }
    }
    return { tasks, data: d };
  }

  function same(a: ReturnType<typeof computeUsage>, b: ReturnType<typeof computeUsage>) {
    expect([...a.byAssignment.keys()].sort()).toEqual([...b.byAssignment.keys()].sort());
    for (const [id, x] of a.byAssignment) {
      const y = b.byAssignment.get(id)!;
      const pick = (c: typeof x) => ({
        work: c.work,
        cost: c.cost,
        overtime: c.overtime,
        overtimeCost: c.overtimeCost,
        start: c.start,
        finish: c.finish,
        savedFinish: c.savedFinish,
        typedDays: c.typedDays,
        days: c.spread.days.map((d) => [d.date, d.hours, d.overtime, Boolean(d.edited)]),
        costByDay: [...c.costByDay],
        edits: [...c.edits],
        typing: [...c.typing].sort(),
      });
      expect(pick(y), id).toEqual(pick(x));
    }
    expect([...b.over].sort()).toEqual([...a.over].sort());
    expect([...b.overtimeCap].sort()).toEqual([...a.overtimeCap].sort());
    expect([...b.finishMoves].sort()).toEqual([...a.finishMoves].sort());
    expect(b.anyOvertime).toBe(a.anyOvertime);
  }

  it("gives the same hours, cost and over-allocation as working everything out again", () => {
    const { tasks, data: d } = bigPlan();
    const base = computeUsage({ tasks, data: d });
    expect(base.over.size).toBeGreaterThan(0);
    expect(base.overtimeCap.size).toBeGreaterThan(0);
    const ids = [...base.byAssignment.keys()];
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let round = 0; round < 25; round++) {
      const pending = new Map<string, Map<string, number>>();
      for (let k = 0; k < 1 + Math.floor(rnd() * 4); k++) {
        const id = ids[Math.floor(rnd() * ids.length)]!;
        const c = base.byAssignment.get(id)!;
        const m = pending.get(id) ?? new Map<string, number>();
        // A day inside the task, a zero, or a day past its finish (moves it).
        const days = c.spread.days.map((x) => x.date);
        const r = rnd();
        if (r < 0.2 && c.finish) {
          const f = new Date(`${c.finish}T12:00:00Z`);
          f.setUTCDate(f.getUTCDate() + 1 + Math.floor(rnd() * 5));
          m.set(f.toISOString().slice(0, 10), 6);
        } else if (days.length) {
          m.set(days[Math.floor(rnd() * days.length)]!, r < 0.4 ? 0 : Math.round(rnd() * 14 * 10) / 10);
        }
        pending.set(id, m);
      }
      same(computeUsage({ tasks, data: d, pending }), computeUsage({ tasks, data: d, pending, base }));
    }
  });

  it("works out only the typed tasks' assignments again", () => {
    const { tasks, data: d } = bigPlan();
    const base = computeUsage({ tasks, data: d });
    const typed = [...base.byAssignment.values()][3]!;
    const pending = new Map([[typed.id, new Map([[typed.spread.days[0]!.date, 1]])]]);
    const calc = computeUsage({ tasks, data: d, pending, base });
    for (const [id, c] of calc.byAssignment) {
      if (c.taskId === typed.taskId) expect(c).not.toBe(base.byAssignment.get(id));
      else expect(c).toBe(base.byAssignment.get(id));
    }
  });

  it("ignores a base worked out from other tasks or data", () => {
    const { tasks, data: d } = bigPlan();
    const stale = computeUsage({ tasks, data: { ...d, rates: d.rates.map((r) => ({ ...r, standard_rate: 1 })) } });
    const typed = [...stale.byAssignment.values()][0]!;
    const pending = new Map([[typed.id, new Map([[typed.spread.days[0]!.date, 3]])]]);
    same(computeUsage({ tasks, data: d, pending }), computeUsage({ tasks, data: d, pending, base: stale }));
    same(computeUsage({ tasks, data: d, pending }), computeUsage({ tasks: [...tasks], data: d, pending, base: computeUsage({ tasks, data: d }) }));
  });
});

describe("usage roll-ups count each assignment once (Orion audit)", () => {
  it("a summary row's hours and cost are its subtree's assignments, and its cells add up to them", () => {
    const tasks: UsageTask[] = [
      task("p", "2027-03-01", "2027-03-12"),
      task("s", "2027-03-01", "2027-03-12", { parent_id: "p" }),
      ...TASKS.map((t) => ({ ...t, parent_id: t.parent_id ?? "s" })),
    ];
    const d = data();
    const calc = computeUsage({ tasks, data: d });
    const rows = usageRows({ mode: "task", tasks, data: d });
    const cells = new UsageCells(calc, "week");
    const top = rows.find((r) => r.id === "t:p")!;
    expect(new Set(top.contributors).size).toBe(top.contributors.length);
    expect(top.contributors.sort()).toEqual(["a1", "a2", "a3"]);
    const total = cells.totals(top);
    expect(total.hours).toBe(80 + 40 + 16);
    expect(total.cost).toBe(80 * 50 + 40 * 40 + 16 * 50);
    let h = 0;
    let c = 0;
    for (const cell of cells.row(top).values()) {
      h += cell.hours;
      c += cell.cost;
    }
    expect(h).toBeCloseTo(total.hours, 9);
    expect(c).toBeCloseTo(total.cost, 6);
    // Resource view: every assignment once across the resources.
    const byRes = usageRows({ mode: "resource", tasks, data: d }).filter((r) => r.kind === "resource");
    expect(byRes.flatMap((r) => r.contributors).sort()).toEqual(["a1", "a2", "a3"]);
  });
});
