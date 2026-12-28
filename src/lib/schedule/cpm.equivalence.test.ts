/**
 * computeCpm (the graph engine since 1.30.0) against a verbatim copy of the
 * 1.26.0 implementation that re-scanned every remaining task until nothing
 * moved, on random networks with every link type, lags, constraints,
 * deadlines, ALAP, milestones, cycles, self links, missing predecessors and
 * repeated ids.
 */
import { describe, expect, it } from "vitest";

import { computeCpm, type CpmLink, type CpmResult, type CpmTask } from "@/lib/schedule/cpm";

// ---- 1.26.0 reference (verbatim apart from the name) ----
type ResolvedLink = {
  id: string;
  type: "FS" | "SS" | "FF" | "SF";
  lag: number;
};

function linksOf(t: CpmTask): ResolvedLink[] {
  const raw: CpmLink[] = t.links ?? (t.depends_on ?? []).map((id) => ({ id }));
  return raw.map((l) => ({
    id: l.id,
    type: l.type ?? "FS",
    lag: Number.isFinite(l.lag) ? Number(l.lag) : 0,
  }));
}

function constraintOf(t: CpmTask) {
  const type = (t.constraint?.type ?? "ASAP").toUpperCase();
  const offset = t.constraint?.offset;
  const hasOffset = offset != null && Number.isFinite(offset);
  return { type, offset: hasOffset ? Number(offset) : null };
}

/** SNET/MSO clamp early start; FNET/MFO clamp early finish (as start = finish − duration). */
function clampEarlyStart(t: CpmTask, start: number, d: number) {
  const { type, offset } = constraintOf(t);
  if (offset == null) return start;
  if (type === "SNET") return Math.max(start, offset);
  if (type === "MSO") return offset;
  if (type === "FNET") return Math.max(start, offset - d);
  if (type === "MFO") return offset - d;
  return start;
}

/** SNLT/FNLT clamp late dates. */
function clampLateFinish(t: CpmTask, finish: number, d: number) {
  const { type, offset } = constraintOf(t);
  if (offset == null) return finish;
  if (type === "SNLT") return Math.min(finish, offset + d);
  if (type === "FNLT") return Math.min(finish, offset);
  // 1.57: "must start / finish on" fixes the late date too, as in Project.
  if (type === "MSO") return offset + d;
  if (type === "MFO") return offset;
  return finish;
}

/**
 * Forward/backward pass CPM on day offsets (0-based), with FS/SS/FF/SF links
 * and lag. Duration in whole days; finish = start + duration (exclusive end).
 * Cycles are ignored (their members fall back to offset 0).
 */
function referenceCpm(tasks: CpmTask[]): CpmResult[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const dur = (id: string) => {
    const t = byId.get(id)!;
    if (t.milestone) return 0;
    // A part-day task (1.25) takes less than a day; anything else at least one.
    const d = t.duration_days;
    return d > 0 && d < 1 ? d : Math.max(1, d);
  };
  const links = new Map(
    tasks.map((t) => [
      t.id,
      linksOf(t).filter((l) => byId.has(l.id) && l.id !== t.id),
    ])
  );
  const es = new Map<string, number>();
  const ef = new Map<string, number>();

  const remaining = new Set(tasks.map((t) => t.id));
  let guard = 0;
  while (remaining.size && guard++ < tasks.length * 3) {
    for (const id of [...remaining]) {
      const preds = links.get(id)!;
      if (preds.some((p) => !ef.has(p.id))) continue;
      const d = dur(id);
      let start = 0;
      for (const p of preds) {
        const pS = es.get(p.id)!;
        const pF = ef.get(p.id)!;
        const req =
          p.type === "SS"
            ? pS + p.lag
            : p.type === "FF"
              ? pF + p.lag - d
              : p.type === "SF"
                ? pS + p.lag - d
                : pF + p.lag;
        start = Math.max(start, req);
      }
      start = clampEarlyStart(byId.get(id)!, start, d);
      es.set(id, start);
      ef.set(id, start + d);
      remaining.delete(id);
    }
  }

  const projectEnd = Math.max(0, ...[...ef.values()]);
  const lf = new Map<string, number>();
  const ls = new Map<string, number>();

  const successors = new Map<
    string,
    { id: string; type: string; lag: number }[]
  >();
  for (const t of tasks) {
    for (const l of links.get(t.id)!) {
      const list = successors.get(l.id) ?? [];
      list.push({ id: t.id, type: l.type, lag: l.lag });
      successors.set(l.id, list);
    }
  }

  const remainingB = new Set(tasks.map((t) => t.id));
  guard = 0;
  while (remainingB.size && guard++ < tasks.length * 3) {
    for (const id of [...remainingB]) {
      const succs = successors.get(id) ?? [];
      if (succs.some((s) => !ls.has(s.id))) continue;
      const d = dur(id);
      let finish = projectEnd;
      for (const s of succs) {
        const sS = ls.get(s.id)!;
        const sF = lf.get(s.id)!;
        const req =
          s.type === "SS"
            ? sS - s.lag + d
            : s.type === "FF"
              ? sF - s.lag
              : s.type === "SF"
                ? sF - s.lag + d
                : sS - s.lag;
        finish = Math.min(finish, req);
      }
      finish = clampLateFinish(byId.get(id)!, finish, d);
      const deadline = byId.get(id)!.deadline;
      if (deadline != null && Number.isFinite(deadline)) {
        finish = Math.min(finish, Number(deadline));
      }
      lf.set(id, finish);
      ls.set(id, finish - d);
      remainingB.delete(id);
    }
  }

  for (const t of tasks) {
    if (constraintOf(t).type !== "ALAP") continue;
    const lateS = ls.get(t.id);
    const lateF = lf.get(t.id);
    if (lateS == null || lateF == null) continue;
    // A deadline pulls an ALAP task in to finish on it (as in Project), but
    // never earlier than its predecessors allow.
    if (lateS < (es.get(t.id) ?? 0)) continue;
    es.set(t.id, lateS);
    ef.set(t.id, lateF);
  }

  const projectEndFinal = Math.max(0, ...[...ef.values()]);

  return tasks.map((t) => {
    const earlyS = es.get(t.id) ?? 0;
    const earlyF = ef.get(t.id) ?? earlyS + 1;
    const lateS = ls.get(t.id) ?? earlyS;
    const lateF = lf.get(t.id) ?? earlyF;
    const slack = lateS - earlyS;
    const succs = successors.get(t.id) ?? [];
    let free = succs.length
      ? Number.POSITIVE_INFINITY
      : projectEndFinal - earlyF;
    for (const s of succs) {
      const sS = es.get(s.id) ?? earlyS;
      const sF = ef.get(s.id) ?? earlyF;
      const gap =
        s.type === "SS"
          ? sS - s.lag - earlyS
          : s.type === "FF"
            ? sF - s.lag - earlyF
            : s.type === "SF"
              ? sF - s.lag - earlyS
              : sS - s.lag - earlyF;
      free = Math.min(free, gap);
    }
    const freeFloat = Number.isFinite(free) ? Math.max(0, free) : 0;
    return {
      id: t.id,
      es: earlyS,
      ef: earlyF,
      ls: lateS,
      lf: lateF,
      slack,
      freeFloat,
      // Negative float (a missed deadline or "no later than" date) is
      // critical too, as in Project.
      critical: slack <= 0,
    };
  });
}

// ---- random networks ----
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const TYPES = ["FS", "SS", "FF", "SF", null, undefined] as const;
const CONSTRAINTS = ["ASAP", "ALAP", "MSO", "MFO", "SNET", "SNLT", "FNET", "FNLT", "alap", null, "bogus"];

function network(seed: number, n: number): CpmTask[] {
  const r = rng(seed);
  const tasks: CpmTask[] = [];
  for (let i = 0; i < n; i++) {
    const links: CpmLink[] = [];
    const nLinks = Math.floor(r() * 4);
    for (let k = 0; k < nLinks; k++) {
      // Mostly backwards (a DAG), sometimes forwards (cycles), self or missing.
      const roll = r();
      const target =
        roll < 0.8 && i > 0
          ? Math.floor(r() * i)
          : roll < 0.9
            ? Math.floor(r() * n)
            : roll < 0.95
              ? i
              : n + 5;
      links.push({
        id: `t${target}`,
        type: TYPES[Math.floor(r() * TYPES.length)],
        lag: r() < 0.3 ? Math.floor(r() * 21) - 10 : r() < 0.1 ? null : r() < 0.15 ? Math.round(r() * 16 - 4) / 8 : 0,
      });
    }
    const hasConstraint = r() < 0.25;
    tasks.push({
      id: r() < 0.02 && i > 0 ? `t${i - 1}` : `t${i}`,
      duration_days: r() < 0.15 ? Math.round(r() * 7) / 8 : Math.floor(r() * 30) - 2,
      milestone: r() < 0.08,
      ...(r() < 0.1 ? { depends_on: links.map((l) => l.id) } : { links }),
      constraint: hasConstraint
        ? { type: CONSTRAINTS[Math.floor(r() * CONSTRAINTS.length)], offset: r() < 0.9 ? Math.floor(r() * 200) - 20 : null }
        : undefined,
      deadline: r() < 0.15 ? Math.floor(r() * 300) - 30 : r() < 0.05 ? Number.NaN : null,
    });
  }
  return tasks;
}

function sorted(rows: CpmResult[]) {
  return rows.map((x) => ({ ...x }));
}

describe("computeCpm matches the 1.26.0 passes", () => {
  it("on 400 random networks", { timeout: 120_000 }, () => {
    for (let seed = 1; seed <= 400; seed++) {
      const tasks = network(seed, 5 + (seed % 60));
      expect(sorted(computeCpm(tasks)), `seed ${seed}`).toEqual(sorted(referenceCpm(tasks)));
    }
  });

  it("on a long chain and a wide fan", { timeout: 120_000 }, () => {
    const chain: CpmTask[] = Array.from({ length: 1500 }, (_, i) => ({
      id: `c${i}`,
      duration_days: 1 + (i % 5),
      links: i ? [{ id: `c${i - 1}`, type: i % 7 === 0 ? "SS" : "FS", lag: i % 3 }] : [],
    }));
    // Stored newest first, the order that made the old passes slowest.
    chain.reverse();
    expect(computeCpm(chain)).toEqual(referenceCpm(chain));
    const fan: CpmTask[] = [
      { id: "root", duration_days: 3 },
      ...Array.from({ length: 800 }, (_, i) => ({
        id: `f${i}`,
        duration_days: i % 9,
        links: [{ id: "root" }, ...(i > 10 ? [{ id: `f${i - 10}`, type: "FF" as const, lag: -2 }] : [])],
      })),
    ];
    expect(computeCpm(fan)).toEqual(referenceCpm(fan));
  });
});
