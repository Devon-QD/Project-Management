/**
 * The Gantt's resource load without day cells (1.48.0): built by the
 * interval engine, packed for the wire (`packed: 2`), unpacked in the
 * browser. What the load strip, resources drawer and import page read from
 * it (peaks, weekly worst days, counts, names, task lists, overtime weeks)
 * must equal what they read from the day cells before.
 */
import { describe, expect, it } from "vitest";

import { intervalOverallocation, overviewResult, type LoadInput } from "@/lib/schedule/load-intervals";
import {
  loadCellCount,
  loadResourceName,
  resourceOverallocation,
  resourcePeaks,
  weeklyLoad,
  withoutDayCells,
  type OverallocAssignment,
  type OverallocResource,
  type OverallocResult,
  type OverallocTask,
} from "@/lib/schedule/overallocation";
import { packOverallocation, unpackOverallocation, type OverallocWire } from "@/lib/schedule/overallocation-pack";
import type { WorkCalendar } from "@/lib/working-days";

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    return s / 2 ** 32;
  };
}

const DAY = 86_400_000;
const BASE = Date.UTC(2026, 0, 5);
const isoAt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Contours, typed days, overtime against weekly caps, own calendars, zero max units. */
function randomInput(rnd: () => number): LoadInput {
  const cals: Record<string, WorkCalendar> = {
    six: { weekdays: [false, true, true, true, true, true, true], exceptions: [{ date: isoAt(BASE + 10 * DAY), working: false }] },
    four: { weekdays: [false, true, true, true, true, false, false], exceptions: [] },
  };
  const calIds = [null, null, "six", "four"];
  const tasks: OverallocTask[] = [];
  for (let i = 0; i < 4 + Math.floor(rnd() * 20); i++) {
    const start = BASE + Math.floor(rnd() * 90) * DAY;
    tasks.push({
      id: `t${i}`,
      project_id: "p",
      start_date: isoAt(start),
      end_date: isoAt(start + Math.floor(rnd() * 30) * DAY),
      calendar_id: calIds[Math.floor(rnd() * calIds.length)],
    });
  }
  const resources: OverallocResource[] = [];
  for (let r = 0; r < 2 + Math.floor(rnd() * 5); r++) {
    resources.push({
      id: `r${r}`,
      name: rnd() < 0.3 ? "Crew" : `Crew ${r}`,
      type: rnd() < 0.1 ? "material" : "work",
      max_units: [0.5, 1, 2, 0, null][Math.floor(rnd() * 5)],
      calendar_id: rnd() < 0.3 ? "six" : null,
      max_overtime_week: rnd() < 0.5 ? Math.floor(rnd() * 6) : null,
    });
  }
  const assignments: OverallocAssignment[] = [];
  for (let a = 0; a < 4 + Math.floor(rnd() * 30); a++) {
    const task = tasks[Math.floor(rnd() * tasks.length)]!;
    const kind = rnd();
    assignments.push({
      task_id: task.id,
      resource_id: resources[Math.floor(rnd() * resources.length)]!.id,
      units: [0.25, 0.5, 1, 1.5, 1 / 3][Math.floor(rnd() * 5)]!,
      work_hours: rnd() < 0.3 ? Math.floor(rnd() * 120) : null,
      contour: kind > 0.8 ? ["back_loaded", "bell", "turtle"][Math.floor(rnd() * 3)] : null,
      days:
        kind < 0.2
          ? Array.from({ length: 1 + Math.floor(rnd() * 3) }, (_, i) => ({
              date: isoAt(Date.parse(`${task.start_date}T00:00:00Z`) + i * DAY),
              hours: Math.floor(rnd() * 10),
              overtime_hours: rnd() < 0.5 ? 3 : 0,
            }))
          : null,
      overtime_hours: kind >= 0.2 && kind < 0.45 ? Math.floor(rnd() * 25) : null,
    });
  }
  return {
    tasks,
    resources,
    assignments,
    calendars: { byId: (id) => cals[id] ?? null, projectDefault: () => null },
  };
}

/** Everything the browser reads from the load. */
function read(result: OverallocResult, resourceIds: string[]) {
  return {
    peaks: resourcePeaks(result),
    weeks: weeklyLoad(result),
    cells: loadCellCount(result),
    names: resourceIds.map((id) => loadResourceName(result, id) ?? null),
    resourceTasks: result.resourceTasks ?? {},
    overtimeWeeks: result.overtimeWeeks ?? null,
  };
}

const overWire = (w: OverallocWire): OverallocResult => unpackOverallocation(JSON.parse(JSON.stringify(w)));

describe("the Gantt's load without day cells", () => {
  it("reads exactly as the day cells did, through the wire", () => {
    const rnd = rng(48);
    let capped = 0;
    let packed = 0;
    for (let i = 0; i < 300; i++) {
      const input = randomInput(rnd);
      const ids = [...input.resources.map((r) => r.id), "nobody"];
      const day = resourceOverallocation(input);
      const want = read(day, ids);
      const wire = packOverallocation(overviewResult(intervalOverallocation(input).summary));
      if ((wire as { packed?: number }).packed === 2) packed += 1;
      const got = overWire(wire);
      expect(got.cells).toEqual([]);
      expect(read(got, ids)).toEqual(want);
      // The master Gantt's way: the day result without its cells.
      expect(read(overWire(packOverallocation(withoutDayCells(day))), ids)).toEqual(want);
      if (want.peaks.some((p) => p.overtimeCap)) capped += 1;
    }
    // The cases that matter ran: overtime over a cap, and the packed form.
    expect(capped).toBeGreaterThan(20);
    expect(packed).toBe(300);
  });

  it("is a fraction of the packed day cells", () => {
    const rnd = rng(7);
    const input = randomInput(rnd);
    for (let i = 0; i < 40; i++) {
      const more = randomInput(rnd);
      input.tasks.push(...more.tasks.map((t) => ({ ...t, id: `${t.id}-${i}` })));
      input.assignments.push(...more.assignments.map((a) => ({ ...a, task_id: `${a.task_id}-${i}` })));
    }
    const cells = JSON.stringify(packOverallocation(resourceOverallocation(input))).length;
    const overview = JSON.stringify(packOverallocation(overviewResult(intervalOverallocation(input).summary))).length;
    expect(overview).toBeLessThan(cells / 2);
  });

  it("is sent as it is when it holds something the packed form does not know", () => {
    const input = randomInput(rng(3));
    const result = overviewResult(intervalOverallocation(input).summary);
    const extra = {
      ...result,
      overview: { ...result.overview!, peaks: result.overview!.peaks.map((p) => ({ ...p, note: "x" })) },
    } as OverallocResult;
    expect(packOverallocation(extra)).toBe(extra);
    expect(unpackOverallocation(extra)).toBe(extra);
    const renamed = { ...result, overview: { ...result.overview!, names: { ...result.overview!.names, other: "Other" } } };
    expect(packOverallocation(renamed)).toBe(renamed);
    const withCells = { ...result, cells: resourceOverallocation(input).cells };
    expect(packOverallocation(withCells)).toBe(withCells);
  });

  it("an empty load stays empty", () => {
    const empty = overviewResult(intervalOverallocation({ tasks: [], resources: [], assignments: [] }).summary);
    const back = overWire(packOverallocation(empty));
    expect(loadCellCount(back)).toBe(0);
    expect(resourcePeaks(back)).toEqual([]);
    expect(weeklyLoad(back).size).toBe(0);
  });
});
