/**
 * The critical path with mixed calendars (1.32.0): each task counts working
 * days on its own calendar and links meet through dates.
 *
 * The fixture below was worked out by hand (the comments show the working),
 * then checked against the engines. Calendars have no holidays, so only the
 * weekdays matter. Origin Monday 1 March 2027.
 *
 *   working-day index  Mon1 Tue2 Wed3 Thu4 Fri5 Sat6 Sun7 Mon8 Tue9 Wed10 Thu11 Fri12 Sat13 Sun14 Mon15
 *   C5 (Mon–Fri)         0    1    2    3    4    -    -    5    6     7     8     9     -     -    10
 *   C6 (Mon–Sat)         0    1    2    3    4    5    -    6    7     8     9    10    11     -    12
 *   C7 (every day)       0    1    2    3    4    5    6    7    8     9    10    11    12    13    14
 */
import { describe, expect, it } from "vitest";

import { computeCpm, computeCpmSweeps, cpmDeadlineOffset, type CpmLink, type CpmResult, type CpmTask } from "@/lib/schedule/cpm";
import { cpmCalendarGroups, cpmDayOf } from "@/lib/schedule/cpm-calendars";
import { computeCpmFast, cpmFull, updateCpm } from "@/lib/schedule/cpm-graph";
import { scheduleCpmInput, type CpmSourceTask } from "@/lib/schedule/cpm-inputs";
import type { WorkCalendar } from "@/lib/working-days";

const ORIGIN = "2027-03-01";
const week = (days: number[]): WorkCalendar => ({
  weekdays: [0, 1, 2, 3, 4, 5, 6].map((d) => days.includes(d)),
  exceptions: [],
});
const C5 = week([1, 2, 3, 4, 5]);
const C6 = week([1, 2, 3, 4, 5, 6]);
const C7 = week([0, 1, 2, 3, 4, 5, 6]);

function task(id: string, calendar: WorkCalendar, days: number, links: CpmLink[] = [], extra: Partial<CpmTask> = {}): CpmTask {
  return { id, duration_days: days, links, calendar, ...extra };
}

/**
 * A (5-day crew) feeds two paths to E: B on a 7-day crew, which can use the
 * weekend, and D on a 5-day crew. D finishes later, so D drives E; B has a
 * day of float. A shared axis (before 1.32.0) read it the other way round.
 */
function fixture(deadline = "2027-03-11"): CpmTask[] {
  return [
    // Mon 1 – Fri 5.
    task("A", C5, 5),
    // FS from A: A ends Fri 5, so B starts Sat 6 and ends Tue 9 (index 5 → 9).
    task("B", C7, 4, [{ id: "A", type: "FS" }]),
    // FS from A on the same calendar: Mon 8 – Wed 10 (5 → 8).
    task("D", C5, 3, [{ id: "A", type: "FS" }]),
    // FS from B (ends Tue 9 → C5 index 7) and D (8): Thu 11 – Fri 12 (8 → 10).
    task("E", C5, 2, [
      { id: "B", type: "FS" },
      { id: "D", type: "FS" },
    ]),
    // SS from D + 1 day on F's calendar: D starts Mon 8 (C6 index 6), so Tue 9 – Wed 10 (7 → 9).
    task("F", C6, 2, [{ id: "D", type: "SS", lag: 1 }]),
    // FF from E: E ends Fri 12, so G ends Fri 12 (C7 finish 12) and starts Fri 12 (11).
    task("G", C7, 1, [{ id: "E", type: "FF" }]),
    // FS from E: Sat 13 – Sun 14 (12 → 14). The project finishes Sunday 14.
    task("H", C7, 2, [{ id: "E", type: "FS" }]),
    // FS from D: Thu 11 – Fri 12 (8 → 10). No successor.
    task("I", C5, 2, [{ id: "D", type: "FS" }]),
    // FS from F (ends Wed 10): a milestone at C6 index 9, with a deadline.
    task("J", C6, 0, [{ id: "F", type: "FS" }], {
      milestone: true,
      deadline: cpmDeadlineOffset(ORIGIN, deadline, C6),
    }),
  ];
}

const byId = (rows: CpmResult[]) => new Map(rows.map((r) => [r.id, r]));
const pick = (r: CpmResult | undefined) =>
  r && { es: r.es, ef: r.ef, ls: r.ls, lf: r.lf, slack: r.slack, freeFloat: r.freeFloat, critical: r.critical };

describe("mixed 5-, 6- and 7-day calendars (worked by hand)", () => {
  /*
   * Project finish: H ends Sun 14, so the finish is the end of Sunday 14:
   * C5 index 10 (Mon 15), C6 12, C7 14.
   *
   * Backward pass:
   * - H: lf 14 (C7 finish), ls 12. Float 0.
   * - G: lf 14, ls 13; ef 12. Float 2 (it can take Sat and Sun).
   * - J: lf min(12, deadline Thu 11 = C6 index 10) = 10; ef 9. Float 1.
   * - I: lf 10 (C5 finish: a Mon–Fri crew cannot use the weekend); ef 10. Float 0.
   * - E: from H (FS): H starts Sat 13, C5 index 10; from G (FF): G may end
   *   Sun 14, C5 index 10. lf 10, ls 8; ef 10. Float 0.
   * - F: from J (FS, same calendar): lf 10, ls 8; ef 9. Float 1.
   * - D: from E and I (FS): lf 8; from F (SS + 1): F's late start Tue 9 less
   *   1 day = Mon 8 (C6 index 6), so D may start by Mon 8 (C5 index 5), lf 8.
   *   ls 5 = es. Float 0.
   * - B: from E (FS): E's late start Thu 11 is C7 index 10, so B may end
   *   Wed 10: lf 10, ls 6; ef 9. Float 1.
   * - A: from B (FS): B's late start Sun 7, so A may end Fri 5 (C5 index 5);
   *   from D: 5. lf 5 = ef. Float 0.
   *
   * Free float: B 1 (E could take a later B), G 2 (to the project finish),
   * J 3 (the project finish on C6, past its deadline: free float is not
   * capped by total float, as before); every other task 0.
   */
  const expected: Record<string, ReturnType<typeof pick>> = {
    A: { es: 0, ef: 5, ls: 0, lf: 5, slack: 0, freeFloat: 0, critical: true },
    B: { es: 5, ef: 9, ls: 6, lf: 10, slack: 1, freeFloat: 1, critical: false },
    D: { es: 5, ef: 8, ls: 5, lf: 8, slack: 0, freeFloat: 0, critical: true },
    E: { es: 8, ef: 10, ls: 8, lf: 10, slack: 0, freeFloat: 0, critical: true },
    F: { es: 7, ef: 9, ls: 8, lf: 10, slack: 1, freeFloat: 0, critical: false },
    G: { es: 11, ef: 12, ls: 13, lf: 14, slack: 2, freeFloat: 2, critical: false },
    H: { es: 12, ef: 14, ls: 12, lf: 14, slack: 0, freeFloat: 0, critical: true },
    I: { es: 8, ef: 10, ls: 8, lf: 10, slack: 0, freeFloat: 0, critical: true },
    J: { es: 9, ef: 9, ls: 10, lf: 10, slack: 1, freeFloat: 3, critical: false },
  };

  it("gives the hand-worked dates, float and critical set", () => {
    const got = byId(computeCpm(fixture(), { origin: ORIGIN }));
    for (const [id, want] of Object.entries(expected)) expect(pick(got.get(id)), id).toEqual(want);
    expect([...got.values()].filter((r) => r.critical).map((r) => r.id)).toEqual(["A", "D", "E", "H", "I"]);
  });

  it("offsets read as the hand-worked dates", () => {
    const got = byId(computeCpm(fixture(), { origin: ORIGIN }));
    const day = (cal: WorkCalendar, i: number) => cpmDayOf(ORIGIN, cal, i);
    // Start on the start's working day; finish on the working day before the exclusive end.
    expect([day(C7, got.get("B")!.es), day(C7, got.get("B")!.ef - 1)]).toEqual(["2027-03-06", "2027-03-09"]);
    expect([day(C5, got.get("E")!.es), day(C5, got.get("E")!.ef - 1)]).toEqual(["2027-03-11", "2027-03-12"]);
    expect([day(C6, got.get("F")!.es), day(C6, got.get("F")!.ef - 1)]).toEqual(["2027-03-09", "2027-03-10"]);
    expect([day(C7, got.get("H")!.es), day(C7, got.get("H")!.ef - 1)]).toEqual(["2027-03-13", "2027-03-14"]);
    // B's late finish is Wed 10: one day of float on its 7-day calendar.
    expect(day(C7, got.get("B")!.lf - 1)).toBe("2027-03-10");
  });

  it("a missed deadline gives negative float back along the path that drives it", () => {
    /*
     * J's deadline Tue 9 is C6 index 8, but J sits at 9: float −1. F must
     * end by Tue 9 (lf 8, ef 9): −1. D, through SS + 1: F's late start Mon 8
     * less 1 day is Sat 6 (C6 index 5), so D must start by Fri 5 (C5 index 4):
     * ls 4, es 5: −1. So A must end by Thu 4 (lf 4): −1. B and the rest
     * keep their float.
     */
    const got = byId(computeCpm(fixture("2027-03-09"), { origin: ORIGIN }));
    const slack = Object.fromEntries([...got].map(([id, r]) => [id, r.slack]));
    expect(slack).toEqual({ A: -1, B: 1, D: -1, E: 0, F: -1, G: 2, H: 0, I: 0, J: -1 });
  });

  it("before 1.32.0 a shared axis read it the other way round", () => {
    // Without an origin every offset is on one axis: B's "9" beats D's "8".
    const old = byId(computeCpm(fixture()));
    expect(old.get("B")!.critical).toBe(true);
    expect(old.get("D")!.critical).toBe(false);
  });

  it("the graph engine, the sweep engine and incremental updates agree", () => {
    const tasks = fixture();
    const sweeps = computeCpmSweeps(tasks, { origin: ORIGIN });
    expect(computeCpmFast(tasks, { origin: ORIGIN })).toEqual(sweeps);
    // Lengthen B by two days: it now drives E (B ends Thu 11, E starts Fri 12).
    const next = tasks.map((t) => (t.id === "B" ? { ...t, duration_days: 6 } : t));
    const state = updateCpm(cpmFull(tasks, { origin: ORIGIN }), next, { origin: ORIGIN });
    expect(state.stats.mode).toBe("incremental");
    expect(state.results).toEqual(computeCpmSweeps(next, { origin: ORIGIN }));
    expect(byId(state.results).get("B")!.critical).toBe(true);
  });
});

describe("the input builder (cpm-inputs.ts)", () => {
  const cals: Record<string, WorkCalendar> = { c5: C5, c6: C6, c7: C7 };
  const row = (id: string, cal: string, start: string, end: string, deps: string[] = [], extra: Partial<CpmSourceTask> = {}): CpmSourceTask => ({
    id,
    status: "todo",
    start_date: start,
    end_date: end,
    calendar_id: cal,
    constraint_type: "ASAP",
    constraint_date: null,
    dependencies: deps.map((d) => ({ depends_on_task_id: d, type: "FS", lag_days: 0 })),
    ...extra,
  });
  const lookups = { calendarFor: (id: string | null | undefined) => (id ? cals[id] ?? null : null) };

  it("builds the hand-worked fixture from task rows", () => {
    const input = scheduleCpmInput(
      [
        row("A", "c5", "2027-03-01", "2027-03-05"),
        row("B", "c7", "2027-03-06", "2027-03-09", ["A"]),
        row("D", "c5", "2027-03-08", "2027-03-10", ["A"]),
        row("E", "c5", "2027-03-11", "2027-03-12", ["B", "D"]),
      ],
      lookups
    );
    expect(input.origin).toBe("2027-03-01");
    const got = byId(computeCpm(input.tasks, input));
    expect(got.get("D")!.critical).toBe(true);
    expect(got.get("B")!.slack).toBe(1);
  });

  it("a milestone takes no time; cancelled and N/A tasks are left out", () => {
    const input = scheduleCpmInput(
      [
        row("A", "c5", "2027-03-01", "2027-03-05"),
        row("M", "c5", "2027-03-05", "2027-03-05", ["A"], { milestone: true, deadline: "2027-03-05" }),
        row("X", "c5", "2027-02-01", "2027-02-01", [], { status: "cancelled" }),
        row("Y", "c5", "2027-03-01", "2027-03-01", ["M"], { status: "na" }),
      ],
      lookups
    );
    expect(input.tasks.map((t) => t.id)).toEqual(["A", "M"]);
    // The cancelled task's earlier start does not move the origin.
    expect(input.origin).toBe("2027-03-01");
    const got = byId(computeCpm(input.tasks, input));
    // On its deadline (the end of Fri 5): no float, not −1 as a one-day milestone had.
    expect(got.get("M")).toMatchObject({ es: 5, ef: 5, slack: 0, critical: true });
  });
});

describe("date conversions are exact inverses", () => {
  const holidays: WorkCalendar = {
    weekdays: [false, true, true, true, true, true, false],
    exceptions: [
      { date: "2027-03-03", working: false },
      { date: "2027-03-06", working: true },
      { date: "2027-03-17", working: false },
    ],
  };
  const weekend: WorkCalendar = week([0, 6]);
  const calendars = [C5, C6, C7, holidays, weekend];
  const groups = cpmCalendarGroups(
    calendars.map((calendar) => ({ calendar })),
    ORIGIN
  )!;

  it("backFinish and backStart are the latest offsets the forward conversion allows", () => {
    const { set } = groups;
    for (let a = 0; a < calendars.length; a++) {
      for (let b = 0; b < calendars.length; b++) {
        if (a === b) continue;
        for (let late = -12; late <= 40; late++) {
          // Latest y on b with finish(b → a, y) <= late, by search.
          let fin = -Infinity;
          let st = -Infinity;
          for (let y = -160; y <= 240; y++) {
            if (set.finish(b, a, y) <= late) fin = y;
            if (set.start(b, a, y) <= late) st = y;
          }
          expect(set.backFinish(a, b, late), `finish ${a}→${b} @${late}`).toBe(fin);
          expect(set.backStart(a, b, late), `start ${a}→${b} @${late}`).toBe(st);
        }
      }
    }
  });

  it("one calendar, or calendars with the same days and hours, need no conversion", () => {
    expect(cpmCalendarGroups([{ calendar: C5 }, { calendar: week([1, 2, 3, 4, 5]) }], ORIGIN)).toBeNull();
    expect(cpmCalendarGroups([{ calendar: C5 }, { calendar: C6 }], null)).toBeNull();
    expect(cpmCalendarGroups([{ calendar: C5 }, { calendar: C5, hoursPerDay: 10 }], ORIGIN)?.set.count).toBe(2);
  });
});

// ---- random schedules on mixed calendars -------------------------------------

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

const TYPES = ["FS", "SS", "FF", "SF"] as const;
const CONSTRAINTS = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT"];
const PART = [0.25, 0.5, 0.75];

function randomMixed(rnd: () => number, n: number, partDay: boolean): CpmTask[] {
  const calendars = [C5, C6, C7, week([0, 6]), null];
  const ids = Array.from({ length: n }, (_, i) => `t${i}`);
  return ids.map((id, i) => {
    const links: CpmLink[] = [];
    const k = Math.floor(rnd() * 3);
    for (let j = 0; j < k && i > 0; j++) {
      const lagR = rnd();
      links.push({
        id: ids[Math.floor(rnd() * i)]!,
        type: TYPES[Math.floor(rnd() * 4)],
        lag: lagR < 0.6 ? 0 : partDay && lagR < 0.75 ? PART[Math.floor(rnd() * 3)]! : Math.floor(rnd() * 7) - 2,
      });
    }
    if (rnd() < 0.05) links.push({ id: ids[Math.floor(rnd() * n)]! }); // an occasional loop
    const r = rnd();
    const duration = r < 0.08 ? 0 : partDay && r < 0.2 ? PART[Math.floor(rnd() * 3)]! : 1 + Math.floor(rnd() * 9);
    return {
      id,
      duration_days: duration,
      milestone: duration === 0,
      links,
      calendar: calendars[Math.floor(rnd() * calendars.length)],
      constraint: rnd() < 0.2 ? { type: CONSTRAINTS[Math.floor(rnd() * CONSTRAINTS.length)], offset: Math.floor(rnd() * 50) } : undefined,
      deadline: rnd() < 0.1 ? Math.floor(rnd() * 60) : null,
    };
  });
}

describe("mixed-calendar engines agree on random schedules", () => {
  it("graph engine = sweep engine, whole days", () => {
    const rnd = rng(132);
    for (let i = 0; i < 40; i++) {
      const tasks = randomMixed(rnd, 30 + Math.floor(rnd() * 40), false);
      expect(computeCpmFast(tasks, { origin: ORIGIN })).toEqual(computeCpmSweeps(tasks, { origin: ORIGIN }));
    }
  });

  it("graph engine = sweep engine, part days and hour lags", () => {
    const rnd = rng(1320);
    for (let i = 0; i < 25; i++) {
      const tasks = randomMixed(rnd, 25 + Math.floor(rnd() * 25), true);
      expect(computeCpmFast(tasks, { origin: ORIGIN })).toEqual(computeCpmSweeps(tasks, { origin: ORIGIN }));
    }
  });

  it("incremental updates = a full calculation", () => {
    const rnd = rng(7);
    let tasks = randomMixed(rnd, 60, false);
    let state = cpmFull(tasks, { origin: ORIGIN });
    for (let step = 0; step < 60; step++) {
      const i = Math.floor(rnd() * tasks.length);
      const r = rnd();
      tasks = tasks.map((t, j) =>
        j !== i
          ? t
          : r < 0.5
            ? { ...t, duration_days: 1 + Math.floor(rnd() * 9) }
            : r < 0.7
              ? { ...t, deadline: Math.floor(rnd() * 60) }
              : r < 0.85
                ? { ...t, calendar: [C5, C6, C7][Math.floor(rnd() * 3)] }
                : { ...t, constraint: { type: "SNET", offset: Math.floor(rnd() * 40) } }
      );
      state = updateCpm(state, tasks, { origin: ORIGIN });
      expect(state.results).toEqual(computeCpmSweeps(tasks, { origin: ORIGIN }));
    }
    // A new origin rebuilds the calendar axes.
    const moved = updateCpm(state, tasks, { origin: "2027-02-22" });
    expect(moved.stats.mode).toBe("rebuild");
    expect(moved.results).toEqual(computeCpmSweeps(tasks, { origin: "2027-02-22" }));
  });

  it("one shared calendar gives exactly the answers without calendars", () => {
    const rnd = rng(99);
    for (let i = 0; i < 20; i++) {
      const plain = randomMixed(rnd, 40, true).map((t) => ({ ...t, calendar: undefined }));
      const shared = plain.map((t) => ({ ...t, calendar: C6 }));
      expect(computeCpm(shared, { origin: ORIGIN })).toEqual(computeCpm(plain));
    }
  });
});
