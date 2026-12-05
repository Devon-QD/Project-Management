# Performance architecture: assessment, baseline, bottlenecks, roadmap

Working notes for the owner's "Enterprise Performance Architecture
Transformation" brief. This file holds deliverables 1–4 (assessment,
baseline, evidence-ranked bottlenecks and roadmap). It grows into 6–12
(before/after results, accuracy tests, CPU and memory, database report,
limits, deployment plan) as each release lands.

Three sessions share the brief:

| Area | Owner |
|---|---|
| Orion investigation: recalculation on open, "Saving…" on view, DB writes while viewing, render loops, DOM counts (Phases 1, 6, 9, 14 for Orion) | `orion-5-000-task-perform` session |
| Gantt virtualization, Canvas, dependency display modes, semantic zoom, second screen (Phases 2, 3, 4, 11) | `schedule-planning-studio` session |
| Background import jobs, `import_jobs`, cluster concurrency limit, MSPDI generator (Phase 10 base, Phase 13 import fixtures) | 1.25.0 import rebuild |
| Engine baseline, incremental scheduling, snapshots, interval resource load, performance mode, engine fixture matrix (Phases 5, 7, 8, 12, 13) | this work |

Numbers from the other sessions go in the marked sections when they arrive;
nothing here repeats their measurements.

## 1. Existing architecture (as found at 1.24.1)

**Runtime.** Next.js 15 App Router, React 19, TypeScript. `scripts/pm-tu-serve.mjs`
runs a 3-worker Node cluster behind Caddy on one Ubuntu Docker host
(16 cores, 14 GiB RAM, 3 GiB swap, which was full while these notes were
written). Postgres via node-postgres in production; PGlite in dev and tests.

**Persistence is RAM-first.** Each worker holds whole collections in memory
(`persistentArray` containers: every task, dependency, assignment… of every
project). Writes change RAM and are diffed and flushed to SQL by
`src/lib/persistence/sync.ts`. Workers stay in step through a per-collection
generation counter (`collection_generations`): when another worker commits,
the next request that calls `reloadSqlCollections` reloads every collection
whose generation moved, which means the whole table, all projects.

**Reads are scans.** `listTasks(projectId)` filters the global task array
(every project) and attaches children; `getTask(id)` is a linear `find`.
Anything that calls them per task is quadratic in the store size.

**Live updates.** `/api/live/stream` (SSE) fed by `pg_notify` and a
`live_events` table. A Gantt that receives a task change patches its rows
and then calls `getGanttAction` again for the whole payload.

**The Schedule page (`getGanttAction`).** On every open and every refresh it
runs, for the whole project:

1. `reloadSqlCollections(tasks, dependencies, checklist, status updates,
   segments, { force: true })`;
2. `projectCpm`: CPM input (durations, constraint and deadline offsets on
   each task's calendar) then `computeCpm`;
3. `resourceOverallocation`: every assignment spread day by day into
   resource-day cells, keyed by string and sorted;
4. `ganttFields` (formula fields), `projectLinkWarnings` (an automatic
   scheduling run), at-risk reasons, segments, baselines;
5. returns all of it to the browser in one server-action payload, including
   every resource-day cell.

**Scheduling engines** (`src/lib/schedule/*`, pure functions):

- `cpm.ts` `computeCpm`: forward and backward passes by repeated sweeps over
  the task list until every task is placed (up to 3 × n sweeps), so
  O(n · depth) and O(n²) when the list is not in link order.
- `auto-schedule.ts` (1.23): Kahn ordering (linear), but each move's
  "working days moved" and each duration count calendar days one by one.
- `working-days.ts`: `isWorkingDay` with a calendar scanned the calendar's
  whole exception list (`exceptions.find`) and built a `Date` per day;
  `countWorkingDays` walked every day of the span. CPM offsets count from the
  project start, so on a 29-year programme each constraint or deadline walked
  up to ~10,000 days × every exception.
- `overallocation.ts` + `timephased.ts`: day-by-day spread of every
  assignment over the whole project duration.
- Levelling, Recover the finish, recurrence, effort, cost loading and EVM
  reuse the same calendar helpers.

## 2. Baseline (engine level)

**Method.** `src/lib/perf/fixtures.ts` builds deterministic synthetic
programmes in Orion's shape (5.5 % summaries, 1.66 links per task, 5 %
milestones, 12 % non-FS links, 15 % with lag, 7 resources and 197
assignments per 100 tasks, 10 % contoured assignments, five calendars with
ten holidays a year, 29 years). `src/lib/perf/engine-bench.perf.test.ts`
times each stage `getGanttAction` runs, plus a full automatic reschedule,
reporting median, p95 and worst case over 3–7 runs after a warm-up. The
same host and Node 22.23 were used for every run. No production data was
read; nothing was written to any database.

```bash
PM_TU_BENCH=1 PM_TU_BENCH_SIZES=500,688,2500,5000 PM_TU_BENCH_OUT=bench.json \
  npx vitest run --project perf src/lib/perf/engine-bench.perf.test.ts
```

**Before (1.24.1 engines), milliseconds, median / p95 / worst.**

| Stage | 500 | 688 | 2,500 | 5,000 |
|---|---|---|---|---|
| CPM input (calendar counting) | 582 / 642 / 642 | 877 / 1,000 / 1,000 | 2,885 / 3,542 / 3,542 | 4,704 / 4,872 / 4,872 |
| CPM (`computeCpm`) | 2.3 / 2.9 / 2.9 | 3.4 / 4.1 / 4.1 | 42 / 46 / 46 | 89 / 94 / 94 |
| Link warnings | 120 / 181 / 181 | 136 / 309 / 309 | 307 / 508 / 508 | 533 / 986 / 986 |
| Automatic reschedule, all tasks automatic | 5,610 / 26,907 / 26,907 | 5,775 / 18,322 / 18,322 | 34,380 (1 run) | 63,465 (1 run) |
| Resource load (day cells) | 120 / 149 / 149 | 149 / 171 / 171 | 484 / 576 / 576 | 1,743 / 8,628 / 8,628 |
| Heatmap (weekly + peaks) | 5 / 8 / 8 | 5 / 8 / 8 | 18 / 24 / 24 | 48 / 63 / 63 |
| Resource-day cells sent | 17,589 | 24,717 | 72,972 | 112,075 |
| Resource payload (JSON) | 2.3 MB | 3.3 MB | 10.5 MB | 17.9 MB |
| Task payload (fixture rows, lower bound) | 0.25 MB | 0.35 MB | 1.3 MB | 2.5 MB |

So a 5,000-task Gantt open costs about 7 s of server CPU in these stages
alone (CPM input 4.7 s, resource load 1.7 s, link warnings 0.5 s) and
sends at least 20 MB. 500 → 5,000 tasks is 10× the data and 8–40× the time,
against a target of no more than 1.2–1.3× for routine interactions.

The fixture task rows carry 21 fields; stored tasks carry about 70, so the
real task payload is larger than shown.

**Browser, API and database baseline.** Pending from the Orion and studio
sessions (cold and warm loads, payloads and timings of the real Orion
project, query counts and plans, DOM size, heap, long tasks, frame rates,
second screen). Asked on 2026-12-05.

## 3. Bottlenecks, ranked by measured impact

| # | Bottleneck | Evidence | Impact | Phase |
|---|---|---|---|---|
| B1 | Calendar helpers scan every exception and build a `Date` per day; working-day counts walk every day from the project start | CPM input 4.7 s and automatic reschedule 63 s at 5,000 tasks; both fall to milliseconds with an index (§6) | Critical: every Gantt open, every automatic reschedule, levelling, Recover the finish | 5 |
| B2 | Every resource-day cell is built, sorted and sent to the browser | 112,075 cells, 17.9 MB at 5,000 tasks; 1.7 s (8.6 s worst, GC) to build | Critical: Gantt open payload, browser heap and parse time, every refresh | 8, 9 |
| B3 | Every live change makes every open Gantt refetch the whole `getGanttAction` payload | `gantt-view.tsx` `refresh()` after each task patch | Critical with several viewers: N viewers × whole-project recalculation × 20 MB per edit | 6, 9, 11 (Orion / studio) |
| B4 | `computeCpm` places tasks by repeated sweeps | 89 ms at 5,000, 379 ms at 10,000, 2,266 ms at 25,000 (superlinear) | High at 10,000+, moderate at 5,000 | 5 |
| B5 | Whole-project calculation on every open; nothing calculated is kept | Every open repeats B1, B2, B4 and formula fields | High: opening cost scales with project size, not with the view | 7 |
| B6 | Collection-wide generations: any write to any project's tasks makes every worker reload the whole tasks table | `reloadChanged` reloads whole collections; Gantt open forces it | High with several projects and users | 9 (Orion) |
| B7 | Per-task linear scans (`getTask`, `isAutoLeaf`, `listTasks` in loops) | `rescheduleProject` calls `getTask` per move: O(moves × all tasks) | Medium; quadratic in edits that move many tasks | 9 |
| B8 | Link warnings run a whole automatic-scheduling pass on every open | 533 ms at 5,000 tasks (115 ms with B1 fixed) | Medium | 5, 7 |

## 4. Roadmap (priority order)

Each step is its own release with a changelog entry, a `RELEASE_REPORTING`
row and regression tests, and changes no result.

1. **Calendar index** (B1). Done in this branch: exact per-calendar index of
   exceptions plus a running count of working days; identical answers,
   tested against the original code.
2. **Graph CPM with incremental updates** (B4, Phase 5). Done in this branch:
   flat arrays + Kahn ordering, and `updateCpm` that recalculates only what
   a change reaches, falling back to a full pass whenever the project finish
   moves or the graph changes. Wire into `computeCpm` and `projectCpm` once
   release I (part-day dates, which changes `computeCpm`'s durations) lands.
3. **Interval resource load** (B2, Phase 8). Done in this branch as an
   engine: plain assignments as intervals, everything else through the day
   engine, summed in the same order, so every number is identical. Serve the
   Gantt a weekly and monthly summary plus day cells for the visible range,
   instead of every cell. Needs a small change in `gantt-view.tsx` and
   `overalloc-heatmap.tsx` (studio session's files): coordinate.
4. **Calculated snapshots** (B5, Phase 7): a fingerprint of each project's
   schedule inputs; CPM, load summary, link warnings and roll-ups kept per
   worker and in a Postgres table, with single-flight per worker and an
   advisory lock across workers, stale snapshots flagged and refreshed.
5. **Targeted refresh** (B3, B6: with the Orion session): live events carry
   the changed rows; viewers apply them and fetch only the snapshot delta.
6. **Indexed store reads** (B7): id maps beside the arrays (Orion session
   owns the store files).
7. **Performance profile** (Phase 12): `selectPerformanceProfile(stats)`
   choosing rendering and loading strategy from task count, link density,
   assignments, timeline length, viewport and measured frame time; no
   feature is withheld.
8. **Fixture matrix and benchmark runner** (Phase 13): done for engines
   (`FIXTURE_MATRIX`: volume 500–50,000, link density, timeline, assignment,
   calendar and cost families); HTTP and concurrent-user runs build on the
   1.25.0 import jobs and `scripts/gen-large-mspdi.mjs`.

## 6. Before and after (engines)

Same fixtures, host and runner as §2. Milliseconds, median / p95 / worst.

| Stage | 5,000 before | 5,000 after | 10,000 after | 25,000 after |
|---|---|---|---|---|
| CPM input (calendar counting) | 4,704 / 4,872 / 4,872 | 2.5 / 4.2 / 4.2 | 9.2 / 10 / 10 | 18.5 / 25 / 25 |
| CPM full | 89 / 94 / 94 (sweeps) | 3.8 / 6.2 / 6.2 (graph) | 32 / 42 / 42 | 30 / 37 / 37 |
| CPM after one edit | (full pass) | 0.58 / 0.69 / 0.69 | 4.3 / 5.1 / 5.1 | 3.0 / 6.1 / 6.1 |
| Link warnings | 533 / 986 / 986 | 166 / 202 / 202 | 166 / 237 / 237 | 352 / 406 / 406 |
| Automatic reschedule, all automatic | 63,465 | 179 / 261 / 261 | 427 / 562 / 562 | 713 / 728 / 728 |
| Resource load | 1,743 / 8,628 / 8,628 (day cells) | 123 / 131 / 131 (intervals, includes weekly + peaks) | 316 / 351 / 351 | 570 / 570 / 570 |
| Resource data for the Gantt | 17.9 MB | 2.0 MB summary (7.4 MB with every over-allocated day) | 2.7 MB | 4.0 MB |

For reference, the old engines at 10,000 / 25,000 tasks: `computeCpm`
379 / 2,266 ms, day-cell resource load 1,007 / 2,362 ms (46 MB of cells at
25,000).

## 7. Accuracy tests

- `src/lib/working-days-index.test.ts`: the index against a verbatim copy
  of the original rule on random calendars (duplicate and malformed
  exceptions, Feb 29/30, non-padded dates, dates before 1970, decades-long
  spans, calendars edited after use).
- `src/lib/schedule/cpm-graph.test.ts`: graph CPM against `computeCpm`,
  every field compared with `Object.is`, on 600 random schedules (all link
  types, leads and lags including fractional and NaN, every constraint,
  deadlines, ALAP, milestones, loops, missing and self links, repeated ids)
  and the 5,000-task fixture; incremental CPM against a full recalculation
  after every one of 1,500 random edits (durations, constraints, deadlines,
  milestones, links added and removed, lags, tasks added and removed, several
  tasks at once). Deliberately broken variants fail these tests.
- `src/lib/schedule/load-intervals.test.ts`: interval load against the day
  engine (over-allocated cells with units, hours, overtime and caps, weekly
  loads, peaks, task lists, order, range cells) on 250 random projects
  (contours, typed hours, overtime with weekly caps, split tasks, working-time
  calendars, paired resource and task calendars, same-name resources, NaN
  units, missing tasks) and the 5,000-task fixture.
