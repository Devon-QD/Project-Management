import { describe, expect, it } from "vitest";

import {
  finishChangeLabel,
  levelResources,
  type LevelAssignment,
  type LevelBooking,
  type LevelInput,
  type LevelMode,
  type LevelResource,
  type LevelResult,
  type LevelTask,
} from "@/lib/schedule/leveling";
import type { WorkCalendar } from "@/lib/working-days";

// February 2027: Mondays are the 1st, 8th, 15th and 22nd. No T&T holidays.

function task(id: string, start: string, finish: string, extra: Partial<LevelTask> = {}): LevelTask {
  return { id, title: id.toUpperCase(), start, finish, ...extra };
}

const crew: LevelResource = { id: "crew", name: "Crane crew", type: "work", max_units: 1 };

function on(resource: string, ...taskIds: string[]): LevelAssignment[] {
  return taskIds.map((task_id) => ({ task_id, resource_id: resource, units: 1 }));
}

function level(
  tasks: LevelTask[],
  assignments: LevelAssignment[],
  mode: LevelMode = "allow_finish",
  extra: Partial<LevelInput> = {}
): LevelResult {
  return levelResources({
    tasks,
    resources: extra.resources ?? [crew],
    assignments,
    bookings: extra.bookings,
    projectCalendar: extra.projectCalendar,
    options: { mode, ...extra.options },
  });
}

const moveOf = (r: LevelResult, id: string) => r.moves.find((m) => m.taskId === id);

/** Where every task ends up (moved or not). */
function placed(tasks: LevelTask[], r: LevelResult) {
  const out = new Map(tasks.map((t) => [t.id, { start: t.start!, finish: t.finish! }]));
  for (const m of r.moves) out.set(m.taskId, m.to);
  return out;
}

/** Daily load per resource from the final dates (Mon–Fri). */
function maxLoad(tasks: LevelTask[], assignments: LevelAssignment[], r: LevelResult) {
  const at = placed(tasks, r);
  const load = new Map<string, number>();
  for (const a of assignments) {
    const span = at.get(a.task_id)!;
    for (let d = new Date(`${span.start}T12:00:00Z`); d <= new Date(`${span.finish}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
      const wd = d.getUTCDay();
      if (wd === 0 || wd === 6) continue;
      const key = `${a.resource_id}:${d.toISOString().slice(0, 10)}`;
      load.set(key, (load.get(key) ?? 0) + a.units);
    }
  }
  return Math.max(0, ...load.values());
}

describe("levelResources: the clash resolves", () => {
  it("delays the second task until the crew is free, with a plain reason", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-05"), task("b", "2027-02-01", "2027-02-05")];
    const assignments = on("crew", "a", "b");
    const r = level(tasks, assignments);

    expect(r.moves).toHaveLength(1);
    const b = moveOf(r, "b")!;
    expect(b.to).toEqual({ start: "2027-02-08", finish: "2027-02-12" });
    expect(b.days).toBe(5);
    expect(b.cause).toBe("resource");
    expect(b.reason).toBe("Delayed 5 working days: Crane crew busy on 'A'");
    expect(b.blockedById).toBe("a");
    expect(r.conflicts).toEqual([]);
    expect(maxLoad(tasks, assignments, r)).toBe(1);
    expect(r.finish).toEqual({ before: "2027-02-05", after: "2027-02-12", days: 5 });
    expect(r.resources).toEqual([{ resourceId: "crew", name: "Crane crew", before: 5, after: 0 }]);
  });

  it("moves into the gap: only as far as the overlap needs", () => {
    // A Mon–Wed, B Wed–Fri: B needs to start Thursday.
    const tasks = [task("a", "2027-02-01", "2027-02-03"), task("b", "2027-02-03", "2027-02-05")];
    const r = level(tasks, on("crew", "a", "b"));
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-04", finish: "2027-02-08" });
    expect(moveOf(r, "b")!.days).toBe(1);
  });

  it("keeps the working-day duration across a weekend", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-03"), task("b", "2027-02-02", "2027-02-05")];
    const r = level(tasks, on("crew", "a", "b"));
    // B is 4 working days; it starts Thursday and ends Tuesday.
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-04", finish: "2027-02-09" });
  });

  it("shares a crew that has room: 50% + 50% fits in 100%", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-05"), task("b", "2027-02-01", "2027-02-05")];
    const r = level(tasks, [
      { task_id: "a", resource_id: "crew", units: 0.5 },
      { task_id: "b", resource_id: "crew", units: 0.5 },
    ]);
    expect(r.moves).toEqual([]);
  });

  it("respects a crew available at 200%", () => {
    const tasks = ["a", "b", "c"].map((id) => task(id, "2027-02-01", "2027-02-05"));
    const r = level(tasks, on("crew", "a", "b", "c"), "allow_finish", {
      resources: [{ ...crew, max_units: 2 }],
    });
    expect(r.moves.map((m) => m.taskId)).toEqual(["c"]);
  });

  it("ignores material and cost resources", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-05"), task("b", "2027-02-01", "2027-02-05")];
    const r = level(tasks, on("steel", "a", "b"), "allow_finish", {
      resources: [{ id: "steel", name: "Rebar", type: "material", max_units: 1 }],
    });
    expect(r.moves).toEqual([]);
  });

  it("orders by least float, then priority", () => {
    // C (no resources) makes the finish 12 Feb. A feeds C, so A has no float; B has five days.
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05"),
      task("c", "2027-02-08", "2027-02-12", { links: [{ id: "a" }] }),
    ];
    const r = level(tasks, on("crew", "a", "b"), "within_float");
    expect(r.moves.map((m) => m.taskId)).toEqual(["b"]);

    // Same float: the critical-priority task keeps its place.
    const same = [
      task("a", "2027-02-01", "2027-02-05", { priority: "low" }),
      task("b", "2027-02-01", "2027-02-05", { priority: "critical" }),
    ];
    const r2 = level(same, on("crew", "a", "b"));
    expect(r2.moves.map((m) => m.taskId)).toEqual(["a"]);
  });

  it("earlier start goes first", () => {
    const tasks = [task("a", "2027-02-02", "2027-02-04"), task("b", "2027-02-01", "2027-02-03")];
    const r = level(tasks, on("crew", "a", "b"));
    expect(r.moves.map((m) => m.taskId)).toEqual(["a"]);
    expect(moveOf(r, "a")!.to.start).toBe("2027-02-04");
  });
});

describe("levelResources: protected tasks never move", () => {
  const cases: [string, Partial<LevelTask>, string][] = [
    ["locked dates", { date_locked: true }, "Dates locked"],
    ["must start on", { constraint_type: "MSO", constraint_date: "2027-02-01" }, "Must start on a set date"],
    ["must finish on", { constraint_type: "MFO", constraint_date: "2027-02-05" }, "Must finish on a set date"],
    ["under way (status)", { status: "in_progress" }, "Under way"],
    ["under way (progress)", { progress: 20 }, "Under way"],
    ["under way (actual start)", { actual_start: "2027-02-01" }, "Under way"],
    ["contract deadline", { contract_deadline_id: "cd-1" }, "Contract deadline"],
    ["time bar", { is_time_bar: true }, "Time bar"],
  ];

  for (const [name, flags, label] of cases) {
    it(`${name}: the other task moves instead`, () => {
      // "z" would win the id tie-break if it were not protected.
      const tasks = [task("z", "2027-02-01", "2027-02-05", { priority: "low", ...flags }), task("b", "2027-02-01", "2027-02-05", { priority: "critical" })];
      const r = level(tasks, on("crew", "z", "b"));
      expect(moveOf(r, "z")).toBeUndefined();
      expect(moveOf(r, "b")!.to.start).toBe("2027-02-08");
      expect(r.protected).toEqual([{ taskId: "z", title: "Z", why: label }]);
    });
  }

  it("a protected successor is not pushed: its predecessor stays and the clash is listed", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05"),
      // Contract handover straight after B.
      task("h", "2027-02-08", "2027-02-08", { links: [{ id: "b" }], contract_deadline_id: "cd-9" }),
      // Lots of float elsewhere: the finish could move, H is what stops it.
      task("x", "2027-02-01", "2027-03-31"),
    ];
    const r = level(tasks, on("crew", "a", "b"), "allow_finish");
    expect(moveOf(r, "h")).toBeUndefined();
    // B (id tie-break) cannot move past H, so A has to.
    const moved = r.moves.map((m) => m.taskId);
    expect(moved).not.toContain("h");
    expect(moved).toEqual(["a"]);
  });

  it("lists a clash it cannot fix because the successor is protected", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { date_locked: true }),
      task("b", "2027-02-01", "2027-02-05"),
      task("h", "2027-02-08", "2027-02-08", { links: [{ id: "b" }], is_time_bar: true }),
    ];
    const r = level(tasks, on("crew", "a", "b"), "allow_finish");
    expect(r.moves).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({
      taskId: "b",
      resourceName: "Crane crew",
      first: "2027-02-01",
      last: "2027-02-05",
      days: 5,
    });
    expect(r.conflicts[0]!.reason).toBe(
      "Can't fit 'B' without moving 'H', which is a time-bar task. Crane crew is busy on 'A'."
    );
  });

  it("two protected tasks on one crew: listed, neither moves", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { status: "in_progress" }),
      task("b", "2027-02-01", "2027-02-05", { date_locked: true }),
    ];
    const r = level(tasks, on("crew", "a", "b"));
    expect(r.moves).toEqual([]);
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]!.reason).toBe(
      "Crane crew is over-booked and nothing here can move: 'A' is under way; 'B' has locked dates."
    );
  });

  it("finished tasks still hold their crew but are not listed as protected", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { status: "done", progress: 100 }),
      task("b", "2027-02-01", "2027-02-05"),
    ];
    const r = level(tasks, on("crew", "a", "b"));
    expect(moveOf(r, "b")!.to.start).toBe("2027-02-08");
    expect(r.protected).toEqual([]);
  });
});

describe("levelResources: within float never moves the finish", () => {
  it("uses the float it has", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05"),
      task("long", "2027-02-01", "2027-02-12"),
    ];
    const r = level(tasks, on("crew", "a", "b"), "within_float");
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-08", finish: "2027-02-12" });
    expect(r.finish).toEqual({ before: "2027-02-12", after: "2027-02-12", days: 0 });
    expect(r.conflicts).toEqual([]);
  });

  it("lists what it cannot fix instead of moving the finish", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-05"), task("b", "2027-02-01", "2027-02-05")];
    const r = level(tasks, on("crew", "a", "b"), "within_float");
    expect(r.moves).toEqual([]);
    expect(r.finish.days).toBe(0);
    expect(r.conflicts).toEqual([
      {
        taskId: "b",
        title: "B",
        resourceId: "crew",
        resourceName: "Crane crew",
        first: "2027-02-01",
        last: "2027-02-05",
        days: 5,
        reason: "Can't fit 'B' without moving the finish date. Crane crew is busy on 'A'.",
      },
    ]);
    expect(r.resources).toEqual([{ resourceId: "crew", name: "Crane crew", before: 5, after: 5 }]);
  });

  it("does part of the job: three tasks, room for two", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05"),
      task("c", "2027-02-01", "2027-02-05"),
      task("long", "2027-02-01", "2027-02-12"),
    ];
    const r = level(tasks, on("crew", "a", "b", "c"), "within_float");
    expect(r.moves.map((m) => m.taskId)).toEqual(["b"]);
    expect(r.conflicts.map((c) => c.taskId)).toEqual(["c"]);
    expect(r.finish.days).toBe(0);
  });

  it("never pushes a task past its deadline: it is listed as a conflict instead", () => {
    // A is under way, so B is the one to move; without the deadline it would
    // slide into the float to 8–12 Feb.
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { status: "in_progress", progress: 20 }),
      task("b", "2027-02-01", "2027-02-05", { deadline: "2027-02-10" }),
      task("long", "2027-02-01", "2027-02-12"),
    ];
    const r = level(tasks, on("crew", "a", "b"), "within_float");
    expect(moveOf(r, "b")).toBeUndefined();
    expect(r.conflicts).toHaveLength(1);
    expect(r.conflicts[0]).toMatchObject({ taskId: "b", first: "2027-02-01", last: "2027-02-05", days: 5 });
    expect(r.conflicts[0]!.reason).toBe(
      "Can't fit 'B' without pushing it past its deadline (10 Feb 2027). Crane crew is busy on 'A'."
    );
    expect(r.finish.days).toBe(0);
  });

  it("uses float up to the deadline, and a deadline on the finish day still allows the move", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { status: "in_progress", progress: 20 }),
      task("b", "2027-02-01", "2027-02-05", { deadline: "2027-02-12" }),
      task("long", "2027-02-01", "2027-02-19"),
    ];
    const r = level(tasks, on("crew", "a", "b"), "within_float");
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-08", finish: "2027-02-12" });
    expect(r.conflicts).toEqual([]);
  });

  it("protects a successor's deadline: a predecessor is not delayed into it", () => {
    // C follows B and must finish by 12 Feb. A is under way, so only B could
    // move, and moving B a week would push C to 15–19 Feb.
    const tasks = [
      task("a", "2027-02-01", "2027-02-05", { status: "in_progress", progress: 20 }),
      task("b", "2027-02-01", "2027-02-05"),
      task("c", "2027-02-08", "2027-02-12", { links: [{ id: "b" }], deadline: "2027-02-12" }),
      task("long", "2027-02-01", "2027-02-26"),
    ];
    const r = level(tasks, on("crew", "a", "b"), "within_float");
    expect(moveOf(r, "b")).toBeUndefined();
    expect(moveOf(r, "c")).toBeUndefined();
    expect(r.conflicts[0]!.reason).toBe(
      "Can't fit 'B' without pushing 'C' past its deadline (12 Feb 2027). Crane crew is busy on 'A'."
    );
  });

  it("a tight deadline goes first: the task with more float gives way", () => {
    // Same dates and crew; B's successor C must finish by 12 Feb, so B has no
    // float and A (plenty before 'long' ends) is the one delayed.
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05"),
      task("c", "2027-02-08", "2027-02-12", { links: [{ id: "b" }], deadline: "2027-02-12" }),
      task("long", "2027-02-01", "2027-02-26"),
    ];
    const r = level(tasks, on("crew", "a", "b"), "within_float");
    expect(r.moves.map((m) => m.taskId)).toEqual(["a"]);
    expect(moveOf(r, "a")!.to).toEqual({ start: "2027-02-08", finish: "2027-02-12" });
    expect(r.conflicts).toEqual([]);
  });

  it("allow_finish may slide past a deadline, and says so", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05", { deadline: "2027-02-10" }),
    ];
    const r = level(tasks, on("crew", "a", "b"), "allow_finish");
    const b = moveOf(r, "b")!;
    expect(b.to).toEqual({ start: "2027-02-08", finish: "2027-02-12" });
    expect(b.reason).toBe(
      "Delayed 5 working days: Crane crew busy on 'A'. Now finishes after its deadline (10 Feb 2027)"
    );
  });

  it("never moves the finish on a busy random programme", () => {
    // A seeded spread of tasks over three crews with chains between some.
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const tasks: LevelTask[] = [];
    const assignments: LevelAssignment[] = [];
    for (let i = 0; i < 40; i++) {
      const start = 1 + Math.floor(rnd() * 20);
      const len = 1 + Math.floor(rnd() * 6);
      const s = new Date(Date.UTC(2027, 1, start));
      const f = new Date(Date.UTC(2027, 1, start + len));
      const id = `t${String(i).padStart(2, "0")}`;
      const links = i > 3 && rnd() < 0.3 ? [{ id: `t${String(i - 3).padStart(2, "0")}`, type: "SS", lag: 1 }] : [];
      tasks.push(task(id, s.toISOString().slice(0, 10), f.toISOString().slice(0, 10), { links }));
      assignments.push({ task_id: id, resource_id: ["c1", "c2", "c3"][i % 3]!, units: rnd() < 0.5 ? 1 : 0.5 });
    }
    const resources = ["c1", "c2", "c3"].map((id) => ({ id, name: id, type: "work", max_units: 1 }));
    const r = level(tasks, assignments, "within_float", { resources });
    expect(r.finish.after).toBe(r.finish.before);
    expect(r.finish.days).toBe(0);
    const before = r.finish.before!;
    for (const span of placed(tasks, r).values()) expect(span.finish <= before).toBe(true);
    expect(r.moves.length).toBeGreaterThan(0);
  });
});

describe("levelResources: links and lags are respected", () => {
  /** A long follow-on makes A critical, so B (with float) is the one that waits. */
  const anchor = task("a2", "2027-02-08", "2027-03-05", { links: [{ id: "a" }] });

  it("FS + lag: a successor moves with its delayed predecessor", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      anchor,
      task("b", "2027-02-01", "2027-02-05"),
      // C starts two working days after B finishes (Wed 10th).
      task("c", "2027-02-10", "2027-02-11", { links: [{ id: "b", type: "FS", lag: 2 }] }),
    ];
    const r = level(tasks, on("crew", "a", "b"));
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-08", finish: "2027-02-12" });
    // B finishes Fri 12th → C starts Wed 17th (Mon, Tue = lag).
    const c = moveOf(r, "c")!;
    expect(c.to).toEqual({ start: "2027-02-17", finish: "2027-02-18" });
    expect(c.cause).toBe("logic");
    expect(c.reason).toBe("Delayed 5 working days: waits for 'B', which moved");
    expect(c.waitsForId).toBe("b");
  });

  it("SS, FF and SF links follow their own rules", () => {
    const base = [task("a", "2027-02-01", "2027-02-05"), anchor, task("b", "2027-02-01", "2027-02-05")];
    const r = level(
      [
        ...base,
        // SS+1: starts a working day after B starts.
        task("ss", "2027-02-02", "2027-02-03", { links: [{ id: "b", type: "SS", lag: 1 }] }),
        // FF: finishes with B.
        task("ff", "2027-02-04", "2027-02-05", { links: [{ id: "b", type: "FF" }] }),
        // SF: finishes the day before B starts... B moves, so it may finish later.
        task("sf", "2027-01-28", "2027-01-29", { links: [{ id: "b", type: "SF" }] }),
      ],
      on("crew", "a", "b")
    );
    expect(moveOf(r, "b")!.to.start).toBe("2027-02-08");
    expect(moveOf(r, "ss")!.to).toEqual({ start: "2027-02-09", finish: "2027-02-10" });
    expect(moveOf(r, "ff")!.to).toEqual({ start: "2027-02-11", finish: "2027-02-12" });
    expect(moveOf(r, "sf")!.to).toEqual({ start: "2027-02-04", finish: "2027-02-05" });
  });

  it("negative lag (lead) is kept", () => {
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-05"),
        anchor,
        task("b", "2027-02-01", "2027-02-05"),
        // Overlaps B's last day: FS-1.
        task("c", "2027-02-05", "2027-02-09", { links: [{ id: "b", type: "FS", lag: -1 }] }),
      ],
      on("crew", "a", "b")
    );
    expect(moveOf(r, "c")!.to).toEqual({ start: "2027-02-12", finish: "2027-02-16" });
  });

  it("a successor with its own clash waits for both reasons", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      anchor,
      task("b", "2027-02-01", "2027-02-05"),
      task("c", "2027-02-08", "2027-02-09", { links: [{ id: "b" }] }),
      task("d", "2027-02-15", "2027-02-16"),
    ];
    const r = level(tasks, [...on("crew", "a", "b"), ...on("dozer", "c", "d")], "allow_finish", {
      resources: [crew, { id: "dozer", name: "Dozer", type: "work", max_units: 1 }],
    });
    // B → 8–12; C waits to the 15th, where D has the dozer; C goes on the 17th.
    const c = moveOf(r, "c")!;
    expect(c.to).toEqual({ start: "2027-02-17", finish: "2027-02-18" });
    expect(c.cause).toBe("both");
    expect(c.reason).toBe("Delayed 7 working days: waits for 'B', which moved, and Dozer busy on 'D'");
  });

  it("does not repair a link the stored dates already break", () => {
    // C should follow B (FS) but already starts on B's first day. No clash: nothing moves.
    const r = level(
      [task("b", "2027-02-01", "2027-02-05"), task("c", "2027-02-01", "2027-02-02", { links: [{ id: "b" }] })],
      []
    );
    expect(r.moves).toEqual([]);
  });

  it("keeps a broken link's shortfall, no worse, when the predecessor moves", () => {
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-05"),
        task("b", "2027-02-01", "2027-02-05"),
        // Starts Thursday, two days before B ends.
        task("c", "2027-02-04", "2027-02-05", { links: [{ id: "b" }] }),
      ],
      on("crew", "a", "b")
    );
    // B moves 5 working days; C moves 5 too (still starts two days before B ends).
    expect(moveOf(r, "c")!.to).toEqual({ start: "2027-02-11", finish: "2027-02-12" });
  });

  it("a link on a summary binds its leaf tasks", () => {
    const tasks = [
      task("phase", "2027-02-01", "2027-02-05"),
      task("a", "2027-02-01", "2027-02-05", { parent_id: "phase" }),
      task("b", "2027-02-01", "2027-02-05", { parent_id: "phase" }),
      task("next", "2027-02-08", "2027-02-09", { links: [{ id: "phase" }] }),
    ];
    const r = level(tasks, on("crew", "a", "b"));
    // The summary is never moved itself; its successor follows the later child.
    expect(moveOf(r, "phase")).toBeUndefined();
    expect(moveOf(r, "next")!.to).toEqual({ start: "2027-02-15", finish: "2027-02-16" });
    expect(moveOf(r, "next")!.reason).toBe("Delayed 5 working days: waits for 'PHASE', which moved");
  });

  it("a milestone follows its predecessor", () => {
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-05"),
        task("b", "2027-02-01", "2027-02-05"),
        task("m", "2027-02-05", "2027-02-05", { milestone: true, links: [{ id: "b" }] }),
      ],
      on("crew", "a", "b")
    );
    expect(moveOf(r, "m")!.to).toEqual({ start: "2027-02-12", finish: "2027-02-12" });
  });

  it("a loop of links is left alone", () => {
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-05", { links: [{ id: "b" }] }),
        task("b", "2027-02-01", "2027-02-05", { links: [{ id: "a" }] }),
      ],
      on("crew", "a", "b")
    );
    expect(r.moves).toEqual([]);
    expect(r.conflicts[0]!.reason).toContain("is in a loop of links");
  });

  it("finish no later than limits the slide", () => {
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-05"),
        task("b", "2027-02-01", "2027-02-05", { constraint_type: "FNLT", constraint_date: "2027-02-10" }),
      ],
      on("crew", "a", "b")
    );
    // B can't finish by the 10th after A; A (higher id order loses) can't move ahead of B either way.
    expect(moveOf(r, "b")).toBeUndefined();
    expect(r.conflicts[0]!.reason).toBe(
      `Can't fit 'B' without breaking its "finish no later than" date. Crane crew is busy on 'A'.`
    );
  });
});

describe("levelResources: calendars, other projects and scope", () => {
  const sixDay: WorkCalendar = {
    weekdays: [false, true, true, true, true, true, true],
    exceptions: [],
  };

  it("a task on its own 6-day calendar keeps 6-day working days", () => {
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-06", { calendar: sixDay, ownCalendar: true }),
        task("b", "2027-02-01", "2027-02-06", { calendar: sixDay, ownCalendar: true }),
      ],
      on("crew", "a", "b"),
      "allow_finish",
      { resources: [{ ...crew, calendar: sixDay }] }
    );
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-08", finish: "2027-02-13" });
    expect(moveOf(r, "b")!.days).toBe(6);
  });

  it("a holiday on the project calendar is skipped", () => {
    const cal: WorkCalendar = {
      weekdays: [false, true, true, true, true, true, false],
      exceptions: [{ date: "2027-02-09", working: false }],
    };
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-05", { calendar: cal }),
        task("b", "2027-02-01", "2027-02-05", { calendar: cal }),
      ],
      on("crew", "a", "b"),
      "allow_finish",
      { projectCalendar: cal }
    );
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-08", finish: "2027-02-15" });
    expect(r.finish.days).toBe(5);
  });

  it("time booked on another project counts as taken", () => {
    const bookings: LevelBooking[] = ["01", "02", "03"].map((d) => ({
      user_id: "u-asha",
      date: `2027-02-${d}`,
      units: 1,
      title: "Jetty survey",
      project: "JTY · Jetty works",
    }));
    const r = level([task("a", "2027-02-01", "2027-02-02")], on("asha", "a"), "allow_finish", {
      resources: [{ id: "asha", name: "Asha", type: "work", max_units: 1, user_id: "u-asha" }],
      bookings,
    });
    const a = moveOf(r, "a")!;
    expect(a.to).toEqual({ start: "2027-02-04", finish: "2027-02-05" });
    expect(a.reason).toBe("Delayed 3 working days: Asha busy on 'Jetty survey' (JTY · Jetty works)");
    expect(a.blockedById).toBeNull();
  });

  it("bookings for people not on this project are ignored", () => {
    const r = level([task("a", "2027-02-01", "2027-02-02")], on("crew", "a"), "allow_finish", {
      bookings: [{ user_id: "u-other", date: "2027-02-01", units: 1, title: "X", project: "P" }],
    });
    expect(r.moves).toEqual([]);
  });

  it("two resources for the same person share one pool", () => {
    const r = level(
      [task("a", "2027-02-01", "2027-02-02"), task("b", "2027-02-01", "2027-02-02")],
      [
        { task_id: "a", resource_id: "asha-1", units: 1 },
        { task_id: "b", resource_id: "asha-2", units: 1 },
      ],
      "allow_finish",
      {
        resources: [
          { id: "asha-1", name: "Asha (site)", type: "work", user_id: "u-asha" },
          { id: "asha-2", name: "Asha (QA)", type: "work", user_id: "u-asha" },
        ],
      }
    );
    expect(moveOf(r, "b")!.reason).toBe("Delayed 2 working days: Asha (QA) busy on 'A'");
  });

  it("only the selected resources are levelled", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05"),
      task("c", "2027-02-01", "2027-02-05"),
      task("d", "2027-02-01", "2027-02-05"),
    ];
    const resources = [crew, { id: "dozer", name: "Dozer", type: "work", max_units: 1 }];
    const assignments = [...on("crew", "a", "b"), ...on("dozer", "c", "d")];
    const r = level(tasks, assignments, "allow_finish", { resources, options: { mode: "allow_finish", resourceIds: ["dozer"] } });
    expect(r.moves.map((m) => m.taskId)).toEqual(["d"]);
    expect(r.resources.map((x) => x.name)).toEqual(["Dozer"]);
  });

  it("only tasks starting inside the dates are delayed", () => {
    const tasks = [
      task("a", "2027-02-01", "2027-02-05"),
      task("b", "2027-02-01", "2027-02-05"),
      task("c", "2027-02-15", "2027-02-19"),
      task("d", "2027-02-15", "2027-02-19"),
    ];
    const r = level(tasks, on("crew", "a", "b", "c", "d"), "allow_finish", {
      options: { mode: "allow_finish", from: "2027-02-10", to: "2027-02-28" },
    });
    expect(r.moves.map((m) => m.taskId)).toEqual(["d"]);
    // The clash before the dates is neither fixed nor counted.
    expect(r.conflicts).toEqual([]);
  });

  it("a task needing more than the crew has, on its own, is listed", () => {
    const r = level([task("a", "2027-02-01", "2027-02-02")], [{ task_id: "a", resource_id: "crew", units: 2 }]);
    expect(r.moves).toEqual([]);
    expect(r.conflicts[0]!.reason).toBe("'A' alone needs 200% of Crane crew, which has 100%.");
  });

  it("cancelled and undated tasks are left out", () => {
    const r = level(
      [
        task("a", "2027-02-01", "2027-02-05", { status: "cancelled" }),
        task("b", "2027-02-01", "2027-02-05"),
        { id: "u", title: "Undated", start: null, finish: null },
      ],
      on("crew", "a", "b", "u")
    );
    expect(r.moves).toEqual([]);
  });
});

describe("levelResources: same input, same result", () => {
  function programme(): LevelInput {
    const tasks: LevelTask[] = [];
    const assignments: LevelAssignment[] = [];
    for (let i = 0; i < 24; i++) {
      const day = 1 + (i % 5);
      const id = `t${String(i).padStart(2, "0")}`;
      tasks.push(
        task(id, `2027-02-0${day}`, `2027-02-${String(day + 3 + (i % 3)).padStart(2, "0")}`, {
          priority: ["low", "medium", "high", "critical"][i % 4],
          links: i % 6 === 5 ? [{ id: `t${String(i - 2).padStart(2, "0")}`, type: "FS", lag: 1 }] : [],
        })
      );
      assignments.push({ task_id: id, resource_id: i % 2 ? "crew" : "dozer", units: i % 3 ? 1 : 0.5 });
    }
    return {
      tasks,
      assignments,
      resources: [crew, { id: "dozer", name: "Dozer", type: "work", max_units: 1 }],
      options: { mode: "allow_finish" },
    };
  }

  it("gives the same moves every run", () => {
    const first = levelResources(programme());
    for (let i = 0; i < 3; i++) expect(levelResources(programme())).toEqual(first);
    expect(first.moves.length).toBeGreaterThan(0);
  });

  it("gives the same moves whatever order the rows come in", () => {
    const input = programme();
    const shuffled: LevelInput = {
      ...input,
      tasks: [...input.tasks].reverse(),
      assignments: [...input.assignments].reverse(),
      resources: [...input.resources].reverse(),
    };
    expect(levelResources(shuffled)).toEqual(levelResources(input));
  });

  it("leaves no crew over-booked when the finish may move", () => {
    const input = programme();
    const r = levelResources(input);
    expect(r.conflicts).toEqual([]);
    expect(r.resources.every((x) => x.after === 0)).toBe(true);
    expect(maxLoad(input.tasks, input.assignments, r)).toBeLessThanOrEqual(1);
  });
});

describe("finishChangeLabel", () => {
  it("says it plainly", () => {
    expect(finishChangeLabel(0)).toBe("Finish date unchanged");
    expect(finishChangeLabel(1)).toBe("Finish 1 working day later");
    expect(finishChangeLabel(5)).toBe("Finish 5 working days later");
  });
});

describe("contoured assignments level on their real daily load", () => {
  // Back loaded, 20 h over Mon 1 – Fri 5 Feb: ≈ 0.10, 0.31, 0.52, 0.73, 0.83 of a person a day.
  const shaped: LevelAssignment = { task_id: "a", resource_id: "crew", units: 1, work_hours: 20, contour: "back_loaded" };

  it("leaves a half-time task alone early in the week, where the load is light", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-05"), task("b", "2027-02-01", "2027-02-02")];
    const half: LevelAssignment = { task_id: "b", resource_id: "crew", units: 0.5, work_hours: 8 };
    expect(level(tasks, [shaped, half]).moves).toEqual([]);
    // Flat at 100% the same two tasks clash.
    const flat: LevelAssignment = { task_id: "a", resource_id: "crew", units: 1 };
    expect(level(tasks, [flat, half]).moves.length).toBeGreaterThan(0);
  });

  it("moves a half-time task off the heavy end of the week", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-05"), task("c", "2027-02-04", "2027-02-05")];
    const half: LevelAssignment = { task_id: "c", resource_id: "crew", units: 0.5, work_hours: 8 };
    const r = level(tasks, [shaped, half]);
    expect(r.moves.length).toBe(1);
  });

  it("counts typed days as typed", () => {
    // Everything typed onto Monday: the rest of the week is free.
    const typed: LevelAssignment = {
      task_id: "a",
      resource_id: "crew",
      units: 1,
      work_hours: 8,
      days: [
        { date: "2027-02-01", hours: 8 },
        { date: "2027-02-02", hours: 0 },
        { date: "2027-02-03", hours: 0 },
        { date: "2027-02-04", hours: 0 },
        { date: "2027-02-05", hours: 0 },
      ],
    };
    const tasks = [task("a", "2027-02-01", "2027-02-05"), task("c", "2027-02-02", "2027-02-05")];
    expect(level(tasks, [typed, { task_id: "c", resource_id: "crew", units: 1 }]).moves).toEqual([]);
  });
});

describe("levelResources: letting levelling split tasks", () => {
  // B runs 1–10 Feb (8 working days). The crane crew is booked on a locked
  // 'Pour slab L2' on Wed 3 and Thu 4 Feb.
  const slab = task("slab", "2027-02-03", "2027-02-04", { title: "Pour slab L2", date_locked: true });
  const b = task("b", "2027-02-01", "2027-02-10");
  const split = { split: true };

  it("is off by default: the task is delayed whole", () => {
    const r = level([slab, b], on("crew", "slab", "b"));
    expect(moveOf(r, "b")!.to).toEqual({ start: "2027-02-05", finish: "2027-02-16" });
    expect(moveOf(r, "b")!.segments).toBeUndefined();
  });

  it("pauses the task on the busy days instead, and says why in plain words", () => {
    const r = level([slab, b], on("crew", "slab", "b"), "allow_finish", { options: { mode: "allow_finish", ...split } });
    const m = moveOf(r, "b")!;
    expect(m.to).toEqual({ start: "2027-02-01", finish: "2027-02-12" });
    expect(m.days).toBe(0);
    expect(m.finishDays).toBe(2);
    expect(m.segments).toEqual([
      { start: "2027-02-01", finish: "2027-02-02", reason: null, source: null },
      { start: "2027-02-05", finish: "2027-02-12", reason: "Crane crew on 'Pour slab L2'", source: "leveling" },
    ]);
    expect(m.pauses).toEqual(["Paused 3–4 Feb: Crane crew on 'Pour slab L2'"]);
    expect(m.reason).toBe("Paused 3–4 Feb: Crane crew on 'Pour slab L2'. Finishes 2 working days later");
    expect(r.conflicts).toEqual([]);
    expect(r.resources[0]).toMatchObject({ before: 2, after: 0 });
  });

  it("names the other project when the crew is booked there", () => {
    const crewU = { ...crew, user_id: "u1" };
    const bookings: LevelBooking[] = ["2027-02-03", "2027-02-04"].map((date) => ({
      user_id: "u1",
      date,
      units: 1,
      title: "Deck pour",
      project: "JTY · Jetty works",
    }));
    const r = level([b], on("crew", "b"), "allow_finish", {
      resources: [crewU],
      bookings,
      options: { mode: "allow_finish", ...split },
    });
    expect(moveOf(r, "b")!.pauses).toEqual(["Paused 3–4 Feb: Crane crew on 'Deck pour' (JTY · Jetty works)"]);
  });

  it("keeps every piece at least the minimum length", () => {
    // Busy Tue 2 – Wed 3: a 1-day first piece is too short, so B just starts later.
    const early = task("slab", "2027-02-02", "2027-02-03", { title: "Pour slab L2", date_locked: true });
    const r = level([early, b], on("crew", "slab", "b"), "allow_finish", { options: { mode: "allow_finish", ...split } });
    expect(moveOf(r, "b")!.segments).toBeUndefined();
    expect(moveOf(r, "b")!.to.start).toBe("2027-02-04");
    // With 1-day pieces allowed it pauses after Monday.
    const r1 = level([early, b], on("crew", "slab", "b"), "allow_finish", {
      options: { mode: "allow_finish", ...split, minPieceDays: 1 },
    });
    expect(moveOf(r1, "b")!.segments!.map((x) => [x.start, x.finish])).toEqual([
      ["2027-02-01", "2027-02-01"],
      ["2027-02-04", "2027-02-12"],
    ]);
  });

  it("adds at most the allowed number of pauses", () => {
    const long = task("b", "2027-02-01", "2027-02-12"); // 10 working days
    const blockers = ["2027-02-03", "2027-02-08", "2027-02-11"].map((d, i) =>
      task(`x${i}`, d, d, { title: `Lift ${i + 1}`, date_locked: true })
    );
    const all = [...blockers, long];
    const asg = on("crew", "x0", "x1", "x2", "b");
    const two = moveOf(level(all, asg, "allow_finish", { options: { mode: "allow_finish", ...split } }), "b")!;
    expect(two.pauses).toHaveLength(2);
    expect(two.segments!.map((x) => [x.start, x.finish])).toEqual([
      ["2027-02-01", "2027-02-02"],
      ["2027-02-04", "2027-02-05"],
      ["2027-02-12", "2027-02-19"],
    ]);
    const one = moveOf(level(all, asg, "allow_finish", { options: { mode: "allow_finish", ...split, maxSplits: 1 } }), "b")!;
    expect(one.pauses).toHaveLength(1);
    // One pause: the last 8 days need a clear run (12–23 Feb); delaying all of it would end on the 25th.
    expect(one.to).toEqual({ start: "2027-02-01", finish: "2027-02-23" });
  });

  it("never pauses work before the status date; a task under way may pause after it", () => {
    const crewU = { ...crew, user_id: "u1" };
    const busy = (dates: string[]): LevelBooking[] =>
      dates.map((date) => ({ user_id: "u1", date, units: 1, title: "Deck pour", project: "JTY · Jetty works" }));
    const started = task("b", "2027-02-01", "2027-02-10", { status: "in_progress", progress: 20 });
    // The clash is after the status date: B keeps its start and pauses.
    const after = level([started], on("crew", "b"), "allow_finish", {
      resources: [crewU],
      bookings: busy(["2027-02-03", "2027-02-04"]),
      options: { mode: "allow_finish", ...split, statusDate: "2027-02-02" },
    });
    expect(moveOf(after, "b")!.segments!.map((x) => [x.start, x.finish])).toEqual([
      ["2027-02-01", "2027-02-02"],
      ["2027-02-05", "2027-02-12"],
    ]);
    expect(after.protected).toEqual([]);
    // The clash is on or before the status date: it is in the past, B stays put.
    const before = level([started], on("crew", "b"), "allow_finish", {
      resources: [crewU],
      bookings: busy(["2027-02-02", "2027-02-03"]),
      options: { mode: "allow_finish", ...split, statusDate: "2027-02-03" },
    });
    expect(before.moves).toEqual([]);
    expect(before.protected.map((p) => p.why)).toEqual(["Under way"]);
    // Not split when the option is off.
    const off = level([started], on("crew", "b"), "allow_finish", {
      resources: [crewU],
      bookings: busy(["2027-02-03", "2027-02-04"]),
      options: { mode: "allow_finish", statusDate: "2027-02-02" },
    });
    expect(off.moves).toEqual([]);
  });

  it("respects deadlines in 'Only within float'", () => {
    // Z keeps the project finish late, so only B's deadline limits it.
    const z = task("z", "2027-02-01", "2027-02-26");
    const res = [crew, { id: "other", name: "Other crew", type: "work", max_units: 1 }];
    const asg = [...on("crew", "slab", "b"), ...on("other", "z")];
    const tight = level([slab, { ...b, deadline: "2027-02-11" }, z], asg, "within_float", {
      resources: res,
      options: { mode: "within_float", ...split },
    });
    expect(moveOf(tight, "b")).toBeUndefined();
    expect(tight.conflicts[0]!.reason).toContain("past its deadline (11 Feb 2027)");
    const roomy = level([slab, { ...b, deadline: "2027-02-12" }, z], asg, "within_float", {
      resources: res,
      options: { mode: "within_float", ...split },
    });
    expect(moveOf(roomy, "b")!.to).toEqual({ start: "2027-02-01", finish: "2027-02-12" });
    // Allow the finish to move: a deadline is soft, and the move says so.
    const soft = level([slab, { ...b, deadline: "2027-02-11" }], on("crew", "slab", "b"), "allow_finish", {
      options: { mode: "allow_finish", ...split },
    });
    expect(moveOf(soft, "b")!.reason).toContain("Now finishes after its deadline (11 Feb 2027)");
  });

  it("gives the same answer every run", () => {
    const tasks = [slab, b, task("c", "2027-02-01", "2027-02-12"), task("d", "2027-02-02", "2027-02-09")];
    const asg = on("crew", "slab", "b", "c", "d");
    const opts = { options: { mode: "allow_finish" as const, ...split } };
    const first = level(tasks, asg, "allow_finish", opts);
    const again = level([...tasks].reverse(), [...asg].reverse(), "allow_finish", opts);
    expect(again).toEqual(first);
    expect(first.conflicts).toEqual([]);
  });

  it("an already split task loads only its pieces and moves whole, keeping its pause", () => {
    const pieces = [
      { start: "2027-02-01", finish: "2027-02-02" },
      { start: "2027-02-08", finish: "2027-02-09", reason: "Rain" },
    ];
    const a = task("a", "2027-02-01", "2027-02-09", { segments: pieces });
    // Busy in A's pause: no clash at all.
    const inPause = task("p", "2027-02-03", "2027-02-05", { date_locked: true });
    const r = level([inPause, a], on("crew", "p", "a"));
    expect(r.moves).toEqual([]);
    expect(r.conflicts).toEqual([]);
    // Busy on A's first day: A moves one working day, pause and all.
    const first = task("p", "2027-02-01", "2027-02-01", { date_locked: true });
    const m = moveOf(level([first, a], on("crew", "p", "a")), "a")!;
    expect(m.to).toEqual({ start: "2027-02-02", finish: "2027-02-10" });
    expect(m.segments).toBeUndefined();
  });
});

describe("the Unassigned placeholder", () => {
  it("never moves tasks nobody has been given", () => {
    const tasks = [task("a", "2027-02-01", "2027-02-03"), task("b", "2027-02-01", "2027-02-03")];
    const nobody: LevelResource = { id: "none", name: "Unassigned", type: "work", msp_uid: -65535, max_units: 1 };
    expect(level(tasks, on("none", "a", "b"), "allow_finish", { resources: [nobody] }).moves).toEqual([]);
    // The same tasks with a real crew do clash.
    expect(level(tasks, on("crew", "a", "b")).moves).toHaveLength(1);
  });
});
