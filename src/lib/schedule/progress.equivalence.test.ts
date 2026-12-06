/**
 * scheduleVariance / plannedPctAt / sCurve (planned curve worked out once,
 * halving search for svDays, 1.30.1) against the 1.26.0 versions that
 * re-read every leaf for every day, on random plans including undated
 * tasks, baselines, finish-before-start spans, part-day times and summary
 * rows.
 */
import { describe, expect, it } from "vitest";

import {
  isoDay,
  plannedPctAt,
  round1,
  sCurve,
  scheduleLeaves,
  scheduleVariance,
  taskWeight,
  weightedPctExact,
  type BaselineDates,
  type DateSpan,
} from "@/lib/schedule/progress";
import type { Task } from "@/modules/tasks/store";

// ---- 1.26.0 reference ----
function spanOf(t: Task, baseline?: BaselineDates): DateSpan {
  const b = baseline?.get(t.id);
  if (b?.start && b?.end) return b;
  return { start: t.start_date, end: t.end_date };
}
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
function timelineBounds(leaves: Task[], baseline?: BaselineDates) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const t of leaves) {
    for (const s of [spanOf(t, baseline), { start: t.start_date, end: t.end_date }]) {
      if (s.start) lo = Math.min(lo, isoDay(s.start));
      if (s.end) hi = Math.max(hi, isoDay(s.end));
    }
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? { lo, hi } : null;
}
/** Share of a clock day before "HH:MM" (part-day dates, 1.25). */
function clockShare(time: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? "");
  return m ? Math.min(1, (Number(m[1]) * 60 + Number(m[2])) / 1440) : null;
}
function refPlannedPctAt(tasks: Task[], day: number, baseline?: BaselineDates, at?: string | null): number {
  const leaves = scheduleLeaves(tasks);
  const bounds = timelineBounds(leaves, baseline);
  const atShare = clockShare(at);
  const point = atShare == null ? day + 1 : day + atShare;
  let w = 0;
  let acc = 0;
  for (const t of leaves) {
    const span = spanOf(t, baseline);
    const wt = taskWeight(span);
    w += wt;
    if (span.start && span.end) {
      const own = span.start === t.start_date && span.end === t.end_date;
      const s = isoDay(span.start) + ((own ? clockShare(t.start_time) : null) ?? 0);
      const e = isoDay(span.end) + ((own ? clockShare(t.end_time) : null) ?? 1);
      acc += wt * clamp01(e > s ? (point - s) / (e - s) : point >= e ? 1 : 0);
    } else if (bounds && day >= bounds.hi) {
      acc += wt;
    }
  }
  return w === 0 ? 0 : (acc / w) * 100;
}
function refScheduleVariance(tasks: Task[], opts: { asOf: string; baseline?: BaselineDates }) {
  const asOf = isoDay(opts.asOf);
  const planned = refPlannedPctAt(tasks, asOf, opts.baseline);
  const actual = weightedPctExact(tasks);
  const bounds = timelineBounds(scheduleLeaves(tasks), opts.baseline);
  let svDays = 0;
  if (bounds && asOf >= bounds.lo) {
    let reached = bounds.hi;
    if (actual <= 0) reached = bounds.lo - 1;
    else {
      for (let d = bounds.lo; d <= bounds.hi; d++) {
        if (refPlannedPctAt(tasks, d, opts.baseline) >= actual - 1e-9) {
          reached = d;
          break;
        }
      }
    }
    svDays = reached - asOf;
    if (actual >= 100 && planned >= 100) svDays = Math.max(0, svDays);
  }
  return {
    plannedPct: round1(planned),
    actualPct: round1(actual),
    svPts: round1(actual - planned),
    svDays,
    spi: planned <= 0 ? 1 : actual / planned,
  };
}

// ---- random plans ----
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const BASE = Date.UTC(2020, 0, 1);
const iso = (day: number) => new Date(BASE + day * 86_400_000).toISOString().slice(0, 10);

function task(p: Partial<Task> & Pick<Task, "id">): Task {
  return {
    org_id: "o",
    project_id: "p",
    title: p.id,
    description: "",
    status: "todo",
    priority: "medium",
    assignee_id: null,
    assignee_name: null,
    start_date: null,
    end_date: null,
    progress: 0,
    parent_id: null,
    dependencies: [],
    checklist: [],
    version: 1,
    deleted_at: null,
    updated_at: "2026-01-01T00:00:00Z",
    ...p,
  };
}

const TIMES = ["08:00", "12:30", "17:00", "00:00", "23:59", "7:5", "", "24:00"];
const STATUSES: Task["status"][] = ["todo", "in_progress", "done", "cancelled", "na"];

function plan(seed: number, opts: { inverted: boolean }) {
  const r = rng(seed);
  const n = 3 + Math.floor(r() * 80);
  const tasks: Task[] = [];
  const baseline: BaselineDates = new Map();
  for (let i = 0; i < n; i++) {
    const s = Math.floor(r() * 900);
    let e = s + Math.floor(r() * 120);
    if (opts.inverted && r() < 0.1) e = s - 1 - Math.floor(r() * 20);
    const dated = r() > 0.1;
    tasks.push(
      task({
        id: `t${i}`,
        parent_id: i > 3 && r() < 0.15 ? `t${Math.floor(r() * i)}` : null,
        status: STATUSES[Math.floor(r() * STATUSES.length)]!,
        progress: Math.floor(r() * 101),
        start_date: dated || r() < 0.3 ? iso(s) : null,
        end_date: dated ? iso(e) : null,
        deleted_at: r() < 0.03 ? "2026-01-01T00:00:00Z" : null,
        ...(r() < 0.25 ? { start_time: TIMES[Math.floor(r() * TIMES.length)]!, end_time: TIMES[Math.floor(r() * TIMES.length)]! } : {}),
      })
    );
    if (r() < 0.5) {
      const bs = s + Math.floor(r() * 30) - 15;
      baseline.set(`t${i}`, {
        start: r() < 0.9 ? iso(bs) : null,
        end: iso(opts.inverted && r() < 0.1 ? bs - 3 : bs + Math.floor(r() * 90)),
      });
    }
  }
  return { tasks, baseline, asOf: iso(Math.floor(r() * 1100) - 50) };
}

describe("schedule variance matches the 1.26.0 day-by-day search", () => {
  for (const inverted of [false, true]) {
    it(inverted ? "with finish-before-start spans" : "on well-formed plans", { timeout: 120_000 }, () => {
      for (let seed = 1; seed <= 120; seed++) {
        const { tasks, baseline, asOf } = plan(seed, { inverted });
        for (const b of [undefined, baseline]) {
          expect(scheduleVariance(tasks, { asOf, baseline: b }), `seed ${seed}`).toEqual(
            refScheduleVariance(tasks, { asOf, baseline: b })
          );
          for (const d of [isoDay(asOf), isoDay(asOf) - 400, isoDay(asOf) + 400]) {
            expect(plannedPctAt(tasks, d, b)).toBe(refPlannedPctAt(tasks, d, b));
            for (const at of ["09:15", "00:00", "bad", null]) {
              expect(plannedPctAt(tasks, d, b, at)).toBe(refPlannedPctAt(tasks, d, b, at));
            }
          }
        }
      }
    });
  }

  it("sCurve planned points match", { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { tasks, baseline, asOf } = plan(seed, { inverted: seed % 2 === 0 });
      for (const p of sCurve(tasks, { asOf, baseline })) {
        expect(p.planned).toBe(round1(refPlannedPctAt(tasks, isoDay(p.date), baseline)));
      }
    }
  });
});
