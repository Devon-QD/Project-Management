/**
 * Engine benchmark over the fixture matrix (opt-in).
 *
 *   PM_TU_BENCH=1 npx vitest run --project perf src/lib/perf/engine-bench.perf.test.ts
 *   PM_TU_BENCH=1 PM_TU_BENCH_SIZES=500,688,5000 PM_TU_BENCH_OUT=bench.json npx vitest run ...
 *   PM_TU_BENCH=matrix ...   (every FIXTURE_MATRIX row, not only task volume)
 *
 * Times each stage the Schedule page runs when it opens (CPM input,
 * CPM, link warnings, automatic scheduling, resource load, heatmap) on
 * synthetic projects, and reports median, p95 and worst case. Without
 * PM_TU_BENCH it runs one small size as a smoke test so the harness keeps
 * compiling and working.
 */
import fs from "node:fs";
import v8 from "node:v8";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

import { fixtureAutoTasks, fixtureCpm, fixtureOverallocInput } from "@/lib/perf/engines";
import { FIXTURE_MATRIX, makeFixture, type FixtureSpec, type MatrixRow } from "@/lib/perf/fixtures";
import { jsonBytes, ms, timeIt, type Timing } from "@/lib/perf/measure";
import { autoSchedule, linkWarnings } from "@/lib/schedule/auto-schedule";
import { computeCpmSweeps } from "@/lib/schedule/cpm";
import { resourceOverallocation, resourcePeaks, weeklyLoad } from "@/lib/schedule/overallocation";
import { buildCpmGraph, cpmFull, updateCpm } from "@/lib/schedule/cpm-graph";
import { intervalOverallocation, loadState, updateLoad } from "@/lib/schedule/load-intervals";
import { inputsDigest } from "@/lib/schedule/calc-cache";

const MODE = process.env.PM_TU_BENCH ?? "";
const SIZES = (process.env.PM_TU_BENCH_SIZES ?? "500,688,2500,5000")
  .split(",")
  .map((s) => Number(s.trim()))
  .filter((n) => n > 0);

type StageRow = { stage: string; timing: Timing };
type BenchRow = {
  family: string;
  label: string;
  counts: ReturnType<typeof makeFixture>["counts"];
  stages: StageRow[];
  bytes: Record<string, number>;
  /** Heap each result keeps alive after a full GC (bytes), with PM_TU_BENCH_MEM=1. */
  retained?: Record<string, number>;
  cells: number;
};

/** A full collection, when PM_TU_BENCH_MEM asks for memory figures. */
const gc: (() => void) | null = process.env.PM_TU_BENCH_MEM
  ? (v8.setFlagsFromString("--expose-gc"), vm.runInNewContext("gc") as () => void)
  : null;

/** Heap still held by `fn`'s result after a full GC, against before it ran. */
function retainedBytes(fn: () => unknown): number {
  if (!gc) return 0;
  gc();
  gc();
  const before = process.memoryUsage().heapUsed;
  const keep = fn();
  gc();
  gc();
  const after = process.memoryUsage().heapUsed;
  void keep;
  return Math.max(0, after - before);
}

const RUNS = Number(process.env.PM_TU_BENCH_RUNS ?? 0);
/** Stage names (substrings) to time only once, e.g. "auto schedule" on the old engine. */
const ONCE = (process.env.PM_TU_BENCH_ONCE ?? "").split(",").filter(Boolean);

function bench(row: MatrixRow, opts: { runs?: number } = {}): BenchRow {
  const fx = makeFixture(row.spec);
  const n = fx.counts.tasks;
  const runs = opts.runs ?? (RUNS || (n <= 5000 ? 7 : n <= 10_000 ? 3 : 1));
  const stages: StageRow[] = [];
  const stage = <T,>(name: string, fn: () => T) => {
    const once = ONCE.some((s) => name.includes(s));
    const { timing, result } = timeIt(fn, once ? 1 : runs, once ? 0 : 1);
    stages.push({ stage: name, timing });
    return result;
  };

  const cpmRun = stage("cpm input (calendars)", () => fixtureCpm(fx));
  const cpmInput = cpmRun.tasks;
  const cpm = stage("cpm full (sweeps)", () => computeCpmSweeps(cpmInput, cpmRun));
  stage("cpm graph build", () => buildCpmGraph(cpmInput, cpmRun));
  const state = stage("cpm full (graph)", () => cpmFull(cpmInput, cpmRun));
  // One task a day longer: the incremental pass from that task.
  const leaf = fx.tasks.find((t, i) => i > fx.tasks.length / 3 && t.parent_id && t.dependencies.length && !t.milestone)!;
  const edited = cpmInput.map((t) => (t.id === leaf.id ? { ...t, duration_days: t.duration_days + 1 } : t));
  stage("cpm incremental (1 edit)", () => updateCpm(state, edited, cpmRun));

  const autoTasks = fixtureAutoTasks(fx);
  stage("digest (cpm input)", () => inputsDigest(cpmInput));
  stage("digest (auto input)", () => inputsDigest(autoTasks));
  stage("digest (load input)", () =>
    inputsDigest({ tasks: fx.tasks, resources: fx.resources, assignments: fx.assignments, calendars: fx.calendars })
  );
  stage("link warnings", () =>
    linkWarnings({ tasks: autoTasks, projectStart: fx.projectStart, statusDate: "2030-06-03" })
  );
  const allAuto = new Set(fx.tasks.map((t) => t.id));
  stage("auto schedule (all auto)", () =>
    autoSchedule({ tasks: autoTasks, projectStart: fx.projectStart, statusDate: "2030-06-03", asAuto: allAuto })
  );

  const oaInput = fixtureOverallocInput(fx);
  const overalloc = stage("resource load (day cells)", () => resourceOverallocation(oaInput));
  stage("heatmap (weekly + peaks)", () => {
    weeklyLoad(overalloc);
    return resourcePeaks(overalloc);
  });

  const intervals = stage("resource load (intervals)", () => intervalOverallocation(oaInput));
  const loaded = loadState(oaInput, { calendarsKey: "cal" });
  // One task three days longer: only the resources on it are recalculated.
  const moved = oaInput.assignments[Math.floor(oaInput.assignments.length / 2)]!.task_id;
  const shifted = {
    ...oaInput,
    tasks: oaInput.tasks.map((t) =>
      t.id === moved && t.end_date
        ? { ...t, end_date: new Date(Date.parse(`${t.end_date}T00:00:00Z`) + 3 * 86_400_000).toISOString().slice(0, 10) }
        : t
    ),
  };
  stage("resource load (1 edit, incremental)", () => updateLoad(loaded, shifted, { calendarsKey: "cal" }));

  const retained = gc
    ? {
        "cpm results (sweeps)": retainedBytes(() => computeCpmSweeps(cpmInput, cpmRun)),
        "cpm state (graph)": retainedBytes(() => cpmFull(cpmInput, cpmRun)),
        "resource load (day cells)": retainedBytes(() => resourceOverallocation(oaInput)),
        "resource load (intervals)": retainedBytes(() => intervalOverallocation(oaInput)),
        "resource load state (incremental)": retainedBytes(() => loadState(oaInput, { calendarsKey: "cal" })),
      }
    : undefined;

  return {
    family: row.family,
    label: row.label,
    counts: fx.counts,
    stages,
    retained,
    cells: overalloc.cells.length,
    bytes: {
      tasks: jsonBytes(fx.tasks),
      cpm: jsonBytes(cpm),
      overallocation: jsonBytes(overalloc),
      overallocOver: jsonBytes(overalloc.over),
      loadSummary: jsonBytes({ ...intervals.summary, over: undefined }),
      loadSummaryWithOver: jsonBytes(intervals.summary),
    },
  };
}

function print(rows: BenchRow[]) {
  const lines: string[] = [];
  for (const r of rows) {
    lines.push(
      `\n## ${r.family}: ${r.label} — ${r.counts.tasks} tasks, ${r.counts.links} links, ${r.counts.assignments} assignments, ${r.counts.exceptions} calendar exceptions, ${r.cells} resource-day cells`
    );
    lines.push("stage | median ms | p95 ms | worst ms");
    for (const s of r.stages) {
      lines.push(`${s.stage} | ${ms(s.timing.median)} | ${ms(s.timing.p95)} | ${ms(s.timing.max)}`);
    }
    lines.push(
      `bytes: ${Object.entries(r.bytes)
        .map(([k, v]) => `${k} ${(v / 1024).toFixed(0)} KiB`)
        .join(", ")}`
    );
    if (r.retained) {
      lines.push(
        `retained heap: ${Object.entries(r.retained)
          .map(([k, v]) => `${k} ${(v / 1024 / 1024).toFixed(1)} MiB`)
          .join(", ")}`
      );
    }
  }
  console.log(lines.join("\n"));
}

describe("engine benchmark", () => {
  it.skipIf(Boolean(MODE))("runs on a small fixture (smoke)", () => {
    const row = bench({ family: "smoke", label: "120 tasks", spec: { tasks: 120 } }, { runs: 1 });
    expect(row.counts.tasks).toBe(120);
    expect(row.stages.every((s) => Number.isFinite(s.timing.median))).toBe(true);
  });

  it.runIf(Boolean(MODE))(
    "times every stage",
    () => {
      const rows: MatrixRow[] =
        MODE === "matrix"
          ? FIXTURE_MATRIX.filter((r) => r.family !== "volume" || SIZES.includes((r.spec as FixtureSpec).tasks))
          : SIZES.map((n) => ({ family: "volume", label: `${n} tasks`, spec: { tasks: n } }));
      const out: BenchRow[] = [];
      for (const row of rows) {
        out.push(bench(row));
        print([out.at(-1)!]);
      }
      if (process.env.PM_TU_BENCH_OUT) {
        fs.writeFileSync(
          process.env.PM_TU_BENCH_OUT,
          JSON.stringify({ node: process.version, at: new Date().toISOString(), rows: out }, null, 2)
        );
      }
      expect(out.length).toBe(rows.length);
    },
    60 * 60_000
  );
});
