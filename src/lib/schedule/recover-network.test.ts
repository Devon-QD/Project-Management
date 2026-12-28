/** Recover the finish reads the Gantt's critical path (1.57). */
import { describe, expect, it } from "vitest";

import { computeCpm } from "@/lib/schedule/cpm";
import { scheduleCpmInput, type CpmSourceTask } from "@/lib/schedule/cpm-inputs";
import { planRecovery, type RecoverTask } from "@/lib/schedule/recover-finish";
import { recoverNetwork, type NetworkTask } from "@/lib/schedule/recover-network";
import { dayNumberIso, isoDayNumber, type WorkCalendar } from "@/lib/working-days";

const FIVE: WorkCalendar = { weekdays: [false, true, true, true, true, true, false], exceptions: [] };
const SEVEN: WorkCalendar = { weekdays: [true, true, true, true, true, true, true], exceptions: [] };
const BASE = isoDayNumber("2027-02-01")!;

function random(seed: number) {
  let a = seed * 7919 + 1;
  return () => {
    a = (a * 1103515245 + 12345) % 2147483648;
    return a / 2147483648;
  };
}

function programme(seed: number): NetworkTask[] {
  const r = random(seed);
  const pick = <T,>(list: readonly T[]) => list[Math.floor(r() * list.length)]!;
  const mixed = r() < 0.4;
  const groups = r() < 0.6 ? ["s0", "s1"] : [];
  const out: NetworkTask[] = groups.map((id) => ({
    id, parent: null, start: null, finish: null, milestone: false, calendar: FIVE, hoursPerDay: 8,
    links: [], constraint_type: null, constraint_date: null, started: false, done: false, manual: false,
  }));
  if (groups.length && r() < 0.5) out[1]!.links = [{ id: "s0", type: "FS", lag: 0 }];
  const n = 5 + Math.floor(r() * 9);
  for (let i = 0; i < n; i++) {
    const calendar = mixed && r() < 0.5 ? SEVEN : FIVE;
    let from = BASE + Math.floor(r() * 30);
    while (calendar === FIVE && [0, 6].includes(new Date(`${dayNumberIso(from)}T00:00:00Z`).getUTCDay())) from++;
    let to = from + Math.floor(r() * 9);
    while (calendar === FIVE && [0, 6].includes(new Date(`${dayNumberIso(to)}T00:00:00Z`).getUTCDay())) to++;
    const milestone = r() < 0.1;
    if (milestone) to = from;
    const state = r();
    const parent = groups.length && r() < 0.7 ? (i < n / 2 ? "s0" : "s1") : null;
    out.push({
      id: `t${i}`, parent, start: dayNumberIso(from), finish: dayNumberIso(to), milestone, calendar, hoursPerDay: 8,
      links: i
        ? [...new Set([Math.floor(r() * i), Math.floor(r() * i)])]
            .filter(() => r() < 0.7)
            .map((k) => ({ id: `t${k}`, type: pick(["FS", "FS", "FS", "SS", "FF"] as const), lag: pick([0, 0, 0, 1, -1]) }))
        : [],
      constraint_type: null, constraint_date: null,
      started: state < 0.25, done: state < 0.12, manual: r() < 0.5,
    });
  }
  return out;
}

const gantt = (tasks: NetworkTask[]) => {
  const rows: CpmSourceTask[] = tasks.map((t) => ({
    id: t.id, parent_id: t.parent, start_date: t.start, end_date: t.finish, milestone: t.milestone,
    status: t.done ? "done" : t.started ? "in_progress" : "todo", progress: t.done ? 100 : t.started ? 40 : 0,
    schedule_mode: t.manual ? "manual" : "auto", calendar_id: t.id,
    dependencies: t.links.map((l) => ({ depends_on_task_id: l.id, type: l.type ?? "FS", lag_days: l.lag ?? 0 })),
  })) as unknown as CpmSourceTask[];
  const cal = new Map(tasks.map((t) => [t.id, t.calendar]));
  const input = scheduleCpmInput(rows, { calendarFor: (id) => cal.get(id!) ?? null, hoursPerDayFor: () => 8 });
  const parents = new Set(tasks.map((t) => t.parent));
  return new Map(computeCpm(input.tasks, input).filter((r) => !parents.has(r.id)).map((r) => [r.id, r]));
};

const none = () => null;

describe("recoverNetwork", () => {
  it("names the same critical tasks as the Gantt", () => {
    let critical = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const tasks = programme(seed);
      const mine = recoverNetwork(tasks)(none);
      const theirs = gantt(tasks);
      expect([seed, [...mine].filter(([, r]) => r.critical).map(([id]) => id)]).toEqual([
        seed, [...theirs.values()].filter((r) => r.critical).map((r) => r.id),
      ]);
      for (const [id, r] of mine) expect([seed, id, r.shift, r.es]).toEqual([seed, id, 0, theirs.get(id)!.es]);
      critical += [...theirs.values()].filter((r) => r.critical).length;
    }
    expect(critical).toBeGreaterThan(400);
  });
});

// ---------------------------------------------------------------------------

const T = (id: string, start: string, finish: string, over: Partial<RecoverTask> = {}): RecoverTask => ({
  id, title: id, start, finish, calendar: FIVE, hoursPerDay: 8, ...over,
});
const plan = (tasks: RecoverTask[], days: number) =>
  planRecovery({
    tasks,
    resources: [{ id: "crew", name: "Crew", type: "work", standard_rate: 100 }],
    assignments: tasks
      .filter((t) => !tasks.some((c) => c.parent_id === t.id))
      .map((t) => ({ id: `a-${t.id}`, task_id: t.id, resource_id: "crew", units: 1, work_hours: null })),
    options: { days, statusDate: "2027-02-01" },
  });

describe("planRecovery on the Gantt's rules", () => {
  it("moves a hand-dated task up when the one before it gets shorter", () => {
    const p = plan([T("dig", "2027-02-01", "2027-02-12"), T("frame", "2027-02-15", "2027-02-26", { links: [{ id: "dig" }], date_locked: true })], 1);
    expect(p.gained).toBe(1);
    expect(p.changes.map((c) => c.taskId)).toEqual(["dig"]);
    expect(p.finish).toEqual({ before: "2027-02-26", after: "2027-02-25" });
  });

  it("gives no overtime to a task with a gap after it", () => {
    const p = plan([T("dig", "2027-02-01", "2027-02-05"), T("frame", "2027-02-15", "2027-02-26", { links: [{ id: "dig" }] })], 2);
    expect(p.changes.map((c) => c.taskId)).toEqual(["frame"]);
    expect(p.finish.after).toBe("2027-02-24");
  });

  it("does not name finished work as standing in the way", () => {
    const p = plan([
      T("old", "2027-01-18", "2027-01-29", { status: "done", progress: 100 }),
      T("now", "2027-02-01", "2027-02-12", { status: "in_progress", progress: 20, links: [{ id: "old" }] }),
    ], 1);
    expect(p.gained).toBe(0);
    expect(p.blocked.map((b) => b.taskId)).toEqual(["now"]);
  });

  it("follows a link between summaries", () => {
    const p = plan([
      T("A", "2027-02-01", "2027-02-12"), T("a1", "2027-02-01", "2027-02-12", { parent_id: "A" }),
      T("B", "2027-02-15", "2027-02-26", { links: [{ id: "A" }] }),
      T("b1", "2027-02-15", "2027-02-26", { parent_id: "B", quantityDriven: true }),
    ], 1);
    expect(p.changes.map((c) => c.taskId)).toEqual(["a1"]);
    expect(p.moves.find((m) => m.taskId === "b1")!.to).toEqual({ start: "2027-02-12", finish: "2027-02-25" });
  });

  it("counts the days that come back when tasks are on different calendars", () => {
    const p = plan([
      T("pour", "2027-02-01", "2027-02-14", { calendar: SEVEN }),
      T("fit", "2027-02-15", "2027-02-19", { links: [{ id: "pour" }] }),
    ], 1);
    expect(p.gained).toBe(1);
    expect(p.finish.after).toBe("2027-02-18");
  });

  it("without a calendar, a weekend between two tasks is not a gap", () => {
    const p = plan([
      T("dig", "2027-02-01", "2027-02-12", { calendar: null }),
      T("frame", "2027-02-15", "2027-02-26", { calendar: null, links: [{ id: "dig" }], quantityDriven: true }),
    ], 1);
    expect(p.changes.map((c) => c.taskId)).toEqual(["dig"]);
    expect(p.gained).toBe(1);
  });
});
