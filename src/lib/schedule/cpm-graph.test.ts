/**
 * The graph engine and its incremental updates must give exactly what the
 * original sweep engine (`computeCpmSweeps`, what `computeCpm` was) gives:
 * every field of every task, on random schedules with every link type, lags
 * and leads, part-day durations and offsets, every constraint, deadlines,
 * ALAP, milestones, loops, links to missing tasks and repeated ids.
 */
import { describe, expect, it } from "vitest";

import { fixtureCpm, fixtureCpmInput } from "@/lib/perf/engines";
import { makeFixture } from "@/lib/perf/fixtures";
import { computeCpm, computeCpmSweeps, type CpmLink, type CpmResult, type CpmTask } from "@/lib/schedule/cpm";
import { buildCpmGraph, computeCpmFast, cpmFull, diffCpmTasks, updateCpm } from "@/lib/schedule/cpm-graph";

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

const TYPES = ["FS", "SS", "FF", "SF", null, undefined] as const;
const CONSTRAINTS = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT", "asap", "snet", null, "BOGUS"];

/** Part-day shares of a working day (release I): offsets, durations and lags can carry them. */
const PART_DAY = [0.125, 0.25, 0.375, 0.5, 0.75, 0.0625];

function randomDuration(rnd: () => number): number {
  const r = rnd();
  if (r < 0.05) return 0;
  // Part-day tasks: under a day, or whole days plus part of one.
  if (r < 0.15) return PART_DAY[Math.floor(rnd() * PART_DAY.length)]!;
  if (r < 0.22) return 1 + Math.floor(rnd() * 6) + PART_DAY[Math.floor(rnd() * PART_DAY.length)]!;
  return 1 + Math.floor(rnd() * 15);
}

function randomLink(rnd: () => number, ids: string[], self: string): CpmLink {
  const r = rnd();
  const id = r < 0.03 ? "missing" : r < 0.05 ? self : ids[Math.floor(rnd() * ids.length)]!;
  const lagR = rnd();
  const lag = lagR < 0.6 ? null : lagR < 0.8 ? Math.floor(rnd() * 9) - 4 : lagR < 0.9 ? 2.5 : lagR < 0.95 ? NaN : undefined;
  return { id, type: TYPES[Math.floor(rnd() * TYPES.length)], lag };
}

/** A random schedule; `acyclic` keeps links pointing back in the list. */
function randomTasks(rnd: () => number, n: number, opts: { acyclic?: boolean; dupes?: boolean; outline?: boolean } = {}): CpmTask[] {
  const ids = Array.from({ length: n }, (_, i) => `t${i}`);
  const tasks: CpmTask[] = ids.map((id, i) => {
    const links: CpmLink[] = [];
    const k = Math.floor(rnd() * 4);
    for (let j = 0; j < k; j++) {
      const pool = opts.acyclic ? ids.slice(0, Math.max(1, i)) : ids;
      links.push(randomLink(rnd, pool, id));
    }
    const ctype = CONSTRAINTS[Math.floor(rnd() * CONSTRAINTS.length)];
    const offsetR = rnd();
    const t: CpmTask = {
      id,
      duration_days: randomDuration(rnd),
      milestone: rnd() < 0.08,
      constraint: {
        type: ctype,
        offset:
          offsetR < 0.6
            ? Math.floor(rnd() * 60) - 5
            : offsetR < 0.7
              ? Math.floor(rnd() * 60) + PART_DAY[Math.floor(rnd() * PART_DAY.length)]!
              : offsetR < 0.8
                ? NaN
                : null,
      },
      deadline: rnd() < 0.15 ? Math.floor(rnd() * 80) : rnd() < 0.05 ? NaN : null,
    };
    // Summaries, fixed starts and finished tasks (1.57).
    if (opts.outline && i > 0 && rnd() < 0.7) t.parent = ids[Math.floor(rnd() * Math.min(i, 6))]!;
    if (opts.outline) t.start = `2027-01-${String(1 + Math.floor(rnd() * 28)).padStart(2, "0")}`;
    if (opts.outline && rnd() < 0.2) t.pin = Math.floor(rnd() * 40);
    if (opts.outline && rnd() < 0.15) t.done = true;
    if (rnd() < 0.15) t.depends_on = links.map((l) => l.id);
    else t.links = links;
    return t;
  });
  if (opts.dupes && n > 3) tasks.push({ ...tasks[1]!, duration_days: 7 });
  // Shuffle so the list is not in link order.
  for (let i = tasks.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [tasks[i], tasks[j]] = [tasks[j]!, tasks[i]!];
  }
  return tasks;
}

function expectSame(actual: CpmResult[], expected: CpmResult[]) {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) {
    const a = actual[i]!;
    const e = expected[i]!;
    for (const k of ["id", "es", "ef", "ls", "lf", "slack", "freeFloat", "critical"] as const) {
      if (!Object.is(a[k], e[k])) {
        throw new Error(`row ${i} (${e.id}) ${k}: got ${String(a[k])}, want ${String(e[k])}`);
      }
    }
  }
}

describe("graph CPM matches the original sweep engine", () => {
  it("is what computeCpm runs", () => {
    const tasks: CpmTask[] = [
      { id: "a", duration_days: 2 },
      { id: "b", duration_days: 0.5, links: [{ id: "a", lag: 0.25 }] },
    ];
    expectSame(computeCpm(tasks), computeCpmFast(tasks));
    expectSame(computeCpm(tasks), computeCpmSweeps(tasks));
  });

  it("random acyclic schedules", () => {
    const rnd = rng(1);
    for (let i = 0; i < 300; i++) {
      const tasks = randomTasks(rnd, 2 + Math.floor(rnd() * 40), { acyclic: true });
      expectSame(computeCpmFast(tasks), computeCpmSweeps(tasks));
    }
  });

  it("random schedules with loops, missing tasks, self links and repeated ids", () => {
    const rnd = rng(2);
    for (let i = 0; i < 300; i++) {
      const tasks = randomTasks(rnd, 2 + Math.floor(rnd() * 30), { dupes: i % 5 === 0 });
      expectSame(computeCpmFast(tasks), computeCpmSweeps(tasks));
    }
  });

  it("empty and single-task schedules", () => {
    expectSame(computeCpmFast([]), computeCpmSweeps([]));
    const one: CpmTask[] = [{ id: "a", duration_days: 3 }];
    expectSame(computeCpmFast(one), computeCpmSweeps(one));
    const ms: CpmTask[] = [{ id: "m", duration_days: 0, milestone: true, constraint: { type: "ALAP" } }];
    expectSame(computeCpmFast(ms), computeCpmSweeps(ms));
  });

  it("an Orion-shaped 5,000-task programme", () => {
    const fx = makeFixture({ tasks: 5000, constraintRatio: 0.1, deadlineRatio: 0.1 });
    const input = fixtureCpmInput(fx);
    expectSame(computeCpmFast(input), computeCpmSweeps(input));
  }, 60_000);

  it("an Orion-shaped programme on its five calendars (dates between calendars, 1.32.0)", () => {
    const fx = makeFixture({ tasks: 5000, constraintRatio: 0.1, deadlineRatio: 0.1 });
    const run = fixtureCpm(fx);
    expectSame(computeCpmFast(run.tasks, run), computeCpmSweeps(run.tasks, run));
  }, 60_000);

  it("a programme with loops of links", () => {
    const fx = makeFixture({ tasks: 800, loops: 6, seed: 9 });
    const input = fixtureCpmInput(fx);
    expectSame(computeCpmFast(input), computeCpmSweeps(input));
  });
});

/** One random edit to a task list (a new list; the old one is untouched). */
function randomEdit(rnd: () => number, tasks: CpmTask[]): CpmTask[] {
  const next = [...tasks];
  const i = Math.floor(rnd() * next.length);
  const t = { ...next[i]! };
  const r = rnd();
  if (r < 0.28) t.duration_days = Math.max(0, t.duration_days + Math.floor(rnd() * 7) - 3);
  else if (r < 0.35) t.duration_days = randomDuration(rnd);
  else if (r < 0.5) t.constraint = { type: CONSTRAINTS[Math.floor(rnd() * CONSTRAINTS.length)], offset: Math.floor(rnd() * 60) };
  else if (r < 0.6) t.deadline = rnd() < 0.3 ? null : Math.floor(rnd() * 80);
  else if (r < 0.66) t.milestone = !t.milestone;
  else if (r < 0.78) {
    const ids = next.map((x) => x.id);
    const links = [...(t.links ?? (t.depends_on ?? []).map((id) => ({ id })))];
    if (links.length && rnd() < 0.5) links.splice(Math.floor(rnd() * links.length), 1);
    else links.push(randomLink(rnd, ids, t.id));
    t.links = links;
    delete t.depends_on;
  } else if (r < 0.84) {
    const links = (t.links ?? []).map((l) => ({ ...l, lag: (Number(l.lag) || 0) + 1 }));
    t.links = links;
  } else if (r < 0.88) {
    next.push({ id: `new${next.length}-${Math.floor(rnd() * 1e6)}`, duration_days: 2, links: [{ id: t.id }] });
  } else if (r < 0.9 && next.length > 2) {
    next.splice(i, 1);
    return next;
  } else {
    // Several tasks at once.
    for (let k = 0; k < 3; k++) {
      const j = Math.floor(rnd() * next.length);
      next[j] = { ...next[j]!, duration_days: 1 + Math.floor(rnd() * 10) };
    }
    return next;
  }
  next[i] = t;
  return next;
}

describe("incremental CPM matches a full recalculation", () => {
  it("random edit sequences on random schedules", () => {
    const rnd = rng(3);
    for (let s = 0; s < 60; s++) {
      let tasks = randomTasks(rnd, 5 + Math.floor(rnd() * 40), { acyclic: s % 3 !== 0 });
      let state = cpmFull(tasks);
      for (let e = 0; e < 25; e++) {
        tasks = randomEdit(rnd, tasks);
        state = updateCpm(state, tasks);
        expectSame(state.results, computeCpmSweeps(tasks));
      }
    }
  });

  it("random edits on an Orion-shaped 5,000-task programme", () => {
    const fx = makeFixture({ tasks: 5000, seed: 5 });
    let tasks = fixtureCpmInput(fx);
    let state = cpmFull(tasks);
    const rnd = rng(4);
    for (let e = 0; e < 12; e++) {
      tasks = randomEdit(rnd, tasks);
      state = updateCpm(state, tasks);
      expectSame(state.results, computeCpmSweeps(tasks));
    }
  }, 60_000);

  it("random edits on an Orion-shaped programme on its five calendars", () => {
    const fx = makeFixture({ tasks: 5000, seed: 5 });
    const { origin } = fixtureCpm(fx);
    let tasks = fixtureCpmInput(fx);
    let state = cpmFull(tasks, { origin });
    const rnd = rng(4);
    for (let e = 0; e < 12; e++) {
      tasks = randomEdit(rnd, tasks);
      state = updateCpm(state, tasks, { origin });
      expectSame(state.results, computeCpmSweeps(tasks, { origin }));
    }
  }, 60_000);

  it("a local edit recalculates a small part of a large programme", () => {
    const fx = makeFixture({ tasks: 5000, seed: 6 });
    // On its five calendars, as the Schedule page runs it.
    const { tasks, origin } = fixtureCpm(fx);
    const state = cpmFull(tasks, { origin });
    // A task early in the programme with float to spare: a day longer.
    const pick = state.results.find((r, i) => r.freeFloat >= 3 && i > 100 && i < 2000)!;
    const next = tasks.map((t) => (t.id === pick.id ? { ...t, duration_days: t.duration_days + 1 } : t));
    const after = updateCpm(state, next, { origin });
    expectSame(after.results, computeCpmSweeps(next, { origin }));
    expect(after.stats.mode).toBe("incremental");
    expect(after.stats.forward).toBeLessThan(50);
    expect(after.stats.results).toBeLessThan(200);
    // Tasks the edit cannot reach keep their result objects.
    const untouched = after.results.filter((r, i) => r === state.results[i]).length;
    expect(untouched).toBeGreaterThan(4800);
  }, 60_000);

  it("no change gives back the same state", () => {
    const tasks = randomTasks(rng(8), 30, { acyclic: true });
    const state = cpmFull(tasks);
    expect(updateCpm(state, tasks.map((t) => ({ ...t })))).toBe(state);
  });
});

describe("summaries, fixed starts and finished tasks (1.57)", () => {
  it("both engines agree on random outlines", () => {
    for (let seed = 1; seed <= 400; seed++) {
      const tasks = randomTasks(rng(seed), 3 + (seed % 30), { outline: true, acyclic: seed % 3 !== 0 });
      expectSame(cpmFull(tasks).results, computeCpmSweeps(tasks));
    }
  });

  it("an edit gives the full answer on random outlines", () => {
    for (let seed = 1; seed <= 250; seed++) {
      const rnd = rng(seed + 9000);
      let tasks = randomTasks(rnd, 4 + (seed % 25), { outline: true, acyclic: true });
      let state = cpmFull(tasks);
      for (let k = 0; k < 6; k++) {
        const next = randomEdit(rnd, tasks);
        const i = Math.floor(rnd() * next.length);
        const r = rnd();
        if (r < 0.2) next[i] = { ...next[i]!, done: !next[i]!.done };
        else if (r < 0.4) next[i] = { ...next[i]!, pin: r < 0.3 ? null : Math.floor(rnd() * 40) };
        else if (r < 0.5) next[i] = { ...next[i]!, start: "2026-12-01" };
        state = updateCpm(state, next);
        expectSame(state.results, cpmFull(next).results);
        tasks = next;
      }
    }
  });
});

describe("diffCpmTasks", () => {
  it("finds changed inputs and structural changes", () => {
    const a: CpmTask[] = [
      { id: "a", duration_days: 2 },
      { id: "b", duration_days: 3, links: [{ id: "a" }] },
    ];
    expect(diffCpmTasks(a, a)).toEqual({ changed: [], structural: false });
    expect(diffCpmTasks(a, [a[0]!, { ...a[1]!, duration_days: 4 }])).toEqual({ changed: ["b"], structural: false });
    expect(diffCpmTasks(a, [a[0]!, { ...a[1]!, links: [{ id: "a", lag: 1 }] }]).structural).toBe(true);
    expect(diffCpmTasks(a, [a[1]!, a[0]!]).structural).toBe(true);
    expect(diffCpmTasks(a, [a[0]!]).structural).toBe(true);
  });

  it("the graph keeps each link once per row, as computeCpm reads them", () => {
    const g = buildCpmGraph([
      { id: "a", duration_days: 1 },
      { id: "b", duration_days: 1, links: [{ id: "a" }, { id: "a", type: "SS" }, { id: "zzz" }, { id: "b" }] },
    ]);
    expect(g.predStart[2]! - g.predStart[1]!).toBe(2);
    expect(Array.from(g.order)).toEqual([0, 1]);
  });
});
