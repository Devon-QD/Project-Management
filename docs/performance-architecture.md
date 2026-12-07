# Performance architecture: assessment, baseline, bottlenecks, roadmap

Working notes for the owner's "Enterprise Performance Architecture
Transformation" brief, engine side. Sections follow the brief's
deliverables: 1 assessment, 2 baseline, 3 bottlenecks, 4 roadmap,
5 improvements made, 6 before and after, 7 scheduling accuracy,
8 resource and financial accuracy, 9 CPU and memory, 10 database,
11 limits, 12 deployment and rollback.

**Status (2026-12-06).** Branch `claude/sweet-galileo-0a5ede`, rebased on
the shared branch at 40386e9 (part-day dates 1.25.0, internet safety 1.26.0,
large schedule imports 1.27.0), proposed as 1.30.0 "Faster scheduling on long
programmes". In the app now: the calendar index (every engine that counts
working days), `computeCpm` on the graph engine, `projectCpm` updating each
project's CPM incrementally, and link warnings kept per worker while their
input is unchanged. Built and tested but not called by the Schedule page:
the interval resource load and the Postgres snapshot tier (see §13 for why).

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

**Real Orion, page level (measured by the Orion session).** Orion
(780efd8a) from a read-only dump of the live data, on the 1.24.1 production
image:

| Measure | 1.24.1 |
|---|---|
| Schedule page GET | 12.8–14.7 s, 25.4 MB (SSR HTML 7.1 MB) |
| In the Flight payload | tasks 9.7 MB, over-allocation 6.32 MB (35,568 cells), CPM 0.65 MB, baselines 0.48 MB |
| CPU profile of an open | 9 s `isoDay` in `scheduleVariance`'s day-by-day planned search, 4.3 s `isWorkingDay`/`ymd`, 2.2 s `Date`, 1.4 s `countWorkingDays`, 0.9 s `plannedPctAt`, 0.9 s `computeCpm` |
| CPM runs per Schedule page | 2: the layout's header KPIs (`criticalTaskIds`, `scheduleVariance`) and `getGanttAction` |
| A tiny project's schedule while Orion is loaded | 3.5–3.8 s, of which 2.3 s is `attachPromotedChildren()` on every request (collections a worker never opened stayed evicted and reloaded each time) |
| /projects | 11.3–12.6 s (`projectKpis` for every project; staging holds two Orion copies) |
| DOM (SSR) | 13,699 load-strip week buttons, 19,906 spans, 2,360 divs; rows were already virtual, the timeline was not |
| Writes while viewing | login + one Orion GET: 1 `user_sessions`, 1 `audit_log`, 1 `live_events` row and 1 generation bump; no task rows; 15 s idle wrote nothing |
| Each flush | `computeOps` stringifies every row of a touched collection: ~0.1 s CPU with 20,223 task rows in RAM (14,140 soft-deleted) |

"Saving…" while viewing was a re-read, not a save: `user_session` live
events passed the Gantt's filter and `refresh()` ran inside the save
transition for the whole ~13 s re-read. The Orion session's 1.26.1 fixes
that (session events no longer reach the Gantt, reads show "Updating…",
refreshes coalesce) and makes `scheduleVariance` 4,833 → 12 ms, the header
critical count 2,022 → 47 ms, `sCurve` 272 → 23 ms and the Gantt's CPM with
inputs 2,449 → 49 ms, with identical output; it packs over-allocation
6.32 MB → 1.10 MB and windows the timeline's header, grid, off-days and
load strip to the screen.

Gantt rendering at 5k/10k/25k (DOM, heap, frames, long tasks, two windows)
is the studio session's and still running when this was written.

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
| B9 | Header KPIs: `scheduleVariance` searches planned dates day by day, and CPM runs again in the layout | 9 s of `isoDay` in Orion's CPU profile; 4.8 s per call | Critical: every page of the project | Orion session (1.26.1) |
| B10 | Collections a worker never opened stay evicted and reload on every request (`attachPromotedChildren`) | 2.3 s on a tiny project's schedule while Orion is loaded | High: every user, every project | Orion session (1.26.1) |
| B11 | Each flush stringifies every row of each touched collection | ~0.1 s CPU per flush at 20,223 task rows | Medium: grows with soft-deleted rows | Import session (owns `sync.ts`) |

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
4. **Calculated snapshots** (B5, Phase 7). Done in this branch as a
   service: a digest of each engine's input; link warnings and the load
   summary kept per worker and in a Postgres table, with single-flight per
   worker and an advisory lock across workers, stale snapshots flagged and
   refreshed. CPM is cheaper to recalculate than to digest, so it is not
   cached (§5).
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

## 5. Improvements made

| # | Change | Files | Bottleneck | Wired in? |
|---|---|---|---|---|
| 1 | **Calendar index.** Each calendar gets an index of its exceptions by day number and a running count of working days (an `Int32Array` prefix sum), cached per calendar object and rebuilt when the calendar changes. `isWorkingDay` is a lookup and `countWorkingDays` a subtraction, for any span. Dates that are not plain `YYYY-MM-DD` (or are past the index) take the original day-by-day path, so odd input answers exactly as before. | `src/lib/working-days.ts` | B1 | Yes: every engine that counts working days |
| 2 | **Graph CPM.** Links in flat arrays (CSR), Kahn ordering, one forward and one backward pass; loops handled exactly as `computeCpm` does. `updateCpm(prev, next)` diffs the inputs and re-propagates from the changed tasks only (heaps keyed by topological rank), with a full backward pass when the project finish moves, and a full rebuild when links change, ids repeat or ALAP is toggled. | `src/lib/schedule/cpm-graph.ts`, `cpm.ts`, `project-cpm.ts` | B4, B5 | Yes: `computeCpm` runs it; `projectCpm` keeps per-project state (16 projects per worker) |
| 3 | **Interval resource load.** Plain assignments (flat, no typed days, overtime, working times or splits) become intervals over day numbers and are summed per resource; every other assignment goes through the existing day engine, in the same order, so every sum is bit-identical. It returns weekly and monthly peaks, the over-allocated days and task lists: what the Gantt strip and heatmap show, without 112,000 day cells. `loadState` / `updateLoad` keep per-resource rows and recalculate only resources whose assignments, tasks, calendars or splits changed. | `src/lib/schedule/load-intervals.ts`, `overallocation.ts` (`assignmentLoad` extracted, no change in behaviour) | B2, B5 | Needs the studio Gantt change |
| 4 | **Calculated snapshots.** `cachedCalc(project, kind, digest, compute)`: SHA-256 of the engine's exact input (`inputsDigest`) plus an engine version as the key; per-worker LRU bounded by count (24) and bytes (96 MiB); single-flight per worker; Postgres tier (`schedule_calc_snapshots`, one row per project and kind) with a transaction-scoped advisory try-lock across workers; stale results only on request, marked stale. Results over 8 MiB stay out of Postgres. | `src/lib/schedule/calc-cache.ts`, `calc-snapshot-store.ts`, `auto-reschedule.ts` | B5, B8 | Memory tier: yes, for link warnings (Gantt, task panel, Respect links). Postgres tier: with the load summary |
| 5 | **Performance profile.** `selectPerformanceProfile(stats, device)` picks virtual rows and overscan, link drawing, DOM or canvas, resource load as cells or summary, heatmap detail, full or incremental CPM, full or delta refresh, from task count, link density, assignments, timeline, visible rows, device memory, cores and measured frame p95. It never hides or disables anything (tested). | `src/lib/perf/profile.ts` | Phase 12 | For the studio Gantt work |
| 6 | **Fixture matrix and benchmark.** Deterministic programmes in Orion's shape from 500 to 50,000 tasks plus link, timeline, assignment, calendar and cost families; a benchmark of every engine stage with median, p95, worst case, payload bytes and retained heap. | `src/lib/perf/fixtures.ts`, `engines.ts`, `measure.ts`, `engine-bench.perf.test.ts` | Phase 13 | Test tooling |

**Phase 7 decision: what to keep as snapshots.** Measured at 5,000 tasks:
digesting the CPM input costs 14 ms and graph CPM 4 ms, so CPM is
recalculated (incrementally) and never cached. Link warnings cost 166 ms
against a 23 ms digest, and the load summary 141 ms against a 39–66 ms
digest, so both are worth keeping in worker memory. Postgres pays only
where reading the row beats recalculating it: a 2.1 MB load summary reads
back in 40 ms (p95 47) against 141 ms, a 4.2 MB one at 25,000 tasks in
139 ms against 438 ms; a 7.8 MB summary with every over-allocated cell
takes 199 ms to read, slower than recalculating, so over-allocated cells are
not stored. Postgres needs no extra infrastructure for this.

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
| Resource load after one edit | (full pass) | 21 / 21 / 21 (incremental) | | 132 / 142 / 142 |
| Resource data for the Gantt | 17.9 MB | 2.0 MB summary (7.4 MB with every over-allocated day) | 2.7 MB | 4.0 MB |

**Server time per Gantt open, 5,000 tasks (engine stages).** Before:
CPM input 4,704 + CPM 89 + link warnings 533 + resource load 1,743 +
heatmap 48 ≈ **7.1 s**. After, calculating everything: 2.5 + 3.8 + 166 +
123 ≈ **0.3 s** (−96 %). With link warnings and the load summary from
worker memory: CPM 6 ms plus their digests (23 + 39 ms) ≈ **70 ms**.
After one edit: incremental CPM 0.6 ms, incremental load 21 ms, link
warnings 166 ms ≈ 190 ms.

For reference, the old engines at 10,000 / 25,000 tasks: `computeCpm`
379 / 2,266 ms, day-cell resource load 1,007 / 2,362 ms (46 MB of cells at
25,000).

## 7. Scheduling accuracy tests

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
- `src/lib/schedule/calendar-index-engines.test.ts`: every
  calendar-dependent engine run twice on three synthetic programmes, once on
  the current calendar code and once on the verbatim 1.24.1
  `working-days.ts` (`__fixtures__/working-days-1.24.1.ts`) swapped in
  underneath with a module mock: CPM input, CPM, link warnings, a full
  automatic reschedule, levelling, durations and finishes must be deeply
  equal. Flipping calendar exceptions in the old module fails all three
  programmes, and a call counter proves the old code really ran.
- The existing suites still pass unchanged: `cpm.test.ts`,
  `auto-schedule.test.ts`, `leveling.test.ts`, `recover-finish.test.ts`,
  `working-time-engines.test.ts` and the recorded-answer regressions
  `no-working-times-regression.test.ts` and `no-overtime-regression.test.ts`.

## 8. Resource and financial accuracy tests

- `src/lib/schedule/load-intervals.test.ts`: interval load against the day
  engine (over-allocated cells with units, hours, overtime and caps, weekly
  loads, peaks, task lists, order, range cells) on 250 random projects
  (contours, typed hours, overtime with weekly caps, split tasks, working-time
  calendars, paired resource and task calendars, same-name resources, NaN
  units, missing tasks) and the 5,000-task fixture; a task longer than ten
  years; malformed dates falling back to the day engine. Incremental load
  (`updateLoad`) equals a full calculation after each of 900 random edits
  (dates, units, hours, contours, overtime, assignments and resources added
  and removed, calendars), and a one-task edit on 5,000 tasks recalculates
  only the resources on that task.
- `src/lib/schedule/calendar-index-engines.test.ts` (above) also compares
  over-allocation (day cells, weekly load, peaks and the interval engine),
  cost loading (total, by task, cost code, week, day and assignment, with
  dated rate tables, cost per use, material and cost resources, own task and
  resource calendars) and planned value (`costThrough`) at four dates. Earned
  value (`computeEvm`) and the S-curve read these figures and calendar days
  only, so they follow.
- `no-working-times-regression.test.ts` keeps cost loading, effort,
  over-allocation, levelling and Recover the finish byte-for-byte equal to
  answers recorded at 1.22.0, now on the calendar index.
- `src/lib/schedule/calc-cache.test.ts`: a snapshot is never served for
  other inputs or another engine version; stale results come back only when
  asked for and marked stale; the Postgres store round-trips and keeps org
  isolation (an ordinary role with org-2 set sees only org-2's snapshots).

## 9. CPU and memory

The engines are synchronous and single-threaded, so their CPU time is the
wall time in §6 and §13. Server CPU per 5,000-task Gantt open falls from
about 7.1 s to about 0.5 s as wired today (§13), and to about 0.3 s once the
interval engine serves the resource load (70 ms with snapshots in memory). While an engine runs it
holds its worker's event loop, so every other request on that worker waits:
seconds per open before, a few hundred milliseconds after.

Heap each result keeps alive after a full GC (`PM_TU_BENCH_MEM=1`):

| Result | 500 tasks | 5,000 tasks | 25,000 tasks |
|---|---|---|---|
| CPM results (`computeCpm`) | 0.3 MiB | 0.8 MiB | 4.1 MiB |
| CPM state (graph, kept for increments) | 0.1 MiB | 1.2 MiB | 5.8 MiB |
| Resource load, day cells | 2.4 MiB | 16.7 MiB | 31.9 MiB |
| Resource load, interval result | 1.1 MiB | 10.8 MiB | 31.9 MiB |
| Resource load state (kept for increments) | 1.4 MiB | 14.6 MiB | 47.3 MiB |

Server-side the interval result is smaller at 5,000 tasks and the same at
25,000, because it still holds every over-allocated day for exact range
queries; the saving that matters is what the browser receives and parses:
17.9 MB → 2.0 MB of JSON at 5,000 tasks (a browser typically needs several
times the JSON size in heap to parse and hold it). Incremental state costs
memory per open project (16 MiB at 5,000 tasks), so it must sit in a small
per-worker LRU when wired, like the snapshots (24 entries, 96 MiB).

The old day-cell engine at 5,000 tasks had an 8.6 s p95 against a 1.7 s
median, most likely garbage collection of its 112,000 cells while the host's
swap was full. The interval engine's p95 stayed within 10 % of its median.

## 10. Database

**What a Gantt open costs in SQL today.** The engines issue no SQL; they
read worker RAM. The open calls `reloadSqlCollections(..., { force: true })`,
which reads `collection_generations` (one primary-key query) and reloads a
whole collection, every project's rows, whenever any worker wrote to it
since (B6). Query counts, plans and timings on a copy of the live data are
the Orion session's (§2); this work did not touch the live database.

**Indexes.** The hot paths have them: `tasks_parent_id_idx`,
`tasks_org_id_idx`, `task_dependencies_depends_on_task_id_idx`, and an index
on every foreign key generated by `tableDdl`. No missing index was found on
the engine paths, because they do not query.

**New table `schedule_calc_snapshots`.** Primary key `(project_id, kind)`:
one row per project and result, replaced by upsert, read by primary key.
Measured on a throwaway Postgres 16 container (tmpfs, never the live
volume):

| Snapshot | JSON | Stored (TOAST-compressed) | Write median / p95 | Read median / p95 | Calculate instead |
|---|---|---|---|---|---|
| Load summary, 5,000 tasks | 2.1 MB | 0.37 MB | 121 / 131 ms | 40 / 47 ms | 141 ms |
| Same with every over-allocated day | 7.8 MB | 0.81 MB | 383 / 541 ms | 199 / 207 ms | 141 ms |
| Load summary, 25,000 tasks | 4.2 MB | 0.92 MB | 231 / 242 ms | 139 / 162 ms | 438 ms |
| Same with every over-allocated day | 25.0 MB | 3.14 MB | 1,290 / 1,698 ms | 478 / 678 ms | 438 ms |

Findings that shaped the code: the 25 MB row crashed a Postgres limited to
512 MB while it parsed the jsonb, so the store refuses snapshots over
8 MiB, and over-allocated cells are not stored. The lock is
`pg_try_advisory_xact_lock` keyed by project and kind: it never waits, and
it is released when the transaction ends, even if a worker dies. The table
is created on first use and now applies the boot-time `org_isolation` row-
level security to itself: boot only protects tables that exist when it runs,
so without that the table would have stayed open until the next restart.
Dropping the table loses nothing but time.

**Recommendations, in order of effect.** (1) Per-project generations or row
deltas instead of whole-collection reloads (B6, Orion session).
(2) Live events carrying the changed rows so viewers stop refetching the
whole schedule (B3). (3) Snapshots to Postgres only for results that take
over ~250 ms (`storeAfterMs`), never over-allocated cells.

## 11. Remaining limits

- **Resource load is still built day by day on the server.** The Gantt
  keeps receiving every resource-day cell, packed (the Orion session's
  format, §13), so the interval engine's server saving (376 → 101 ms at
  5,000 tasks, 1,875 → 396 ms at 25,000) is not taken yet. (Taken in
  1.48.0, §18.4.)
- **Link warnings are not incremental.** They run a whole automatic-
  scheduling pass: 166 ms at 5,000 tasks, 352 ms at 25,000. The kept answer
  covers repeated opens and the task panel, not the first open after an
  edit.
- **The digest grows with the project.** Hashing the inputs costs 39–66 ms
  at 5,000 tasks and 235 ms at 25,000; at that size a hit saves little over
  recalculating. A cheap per-project version (bumped on every write to the
  project) would replace it, and needs per-project generations (B6).
- **Day engine still does the hard cases.** Contoured, hand-typed,
  overtime, working-time and split assignments go day by day (exact by
  design); a programme where most assignments are contoured gains less.
- **Incremental load works per resource.** One edit on a task held by a
  resource that is on most tasks recalculates most of the load.
- **Snapshot writes cost the calculating request.** 120–230 ms, awaited
  inside the lock so other workers find the row; and the lock holds one
  pooled connection while the calculation runs (under 0.5 s at 25,000
  tasks).
- **Scale tested.** Engines measured to 25,000 tasks. 50,000 has not been
  run: the host had about 1.2 GB free and full swap during this work.
- **Found, not changed: CPM mixes calendars.** `projectCpm` turns each
  task's constraint and deadline into working days on that task's own
  calendar, then compares them all on one axis. Orion has 8,060 of 8,285
  links crossing calendars, and the critical count differs by rule set:
  4,336 (Gantt), 1,423 (header KPI), 631 (import report), 2,535 (date-based
  CPM on each task's own calendar), found by the Orion session with an
  independent CPM. A correctness question for the owner, not a performance
  one: this work keeps every result exactly as it was.
- **Engine level only.** HTTP, browser, multi-user and import-to-first-
  render numbers come from the Orion and studio sessions and the 1.25.0
  import jobs.

## 12. Deployment and rollback

Each release ships alone, after the owner says "Yes, redeploy", with a
`package.json` version, a changelog entry and a `RELEASE_REPORTING` row.

| Release | Contents | Data change | Before deploy | Rollback |
|---|---|---|---|---|
| 1.30.0 Faster scheduling on long programmes (this branch) | Calendar index; `computeCpm` on the graph engine (the sweep engine kept as the test reference); `projectCpm` incremental per project; link warnings kept per worker; engine-equivalence tests; benchmark tooling | None | Full unit suite in the test image; CPM and link warnings compared for every project on a staging copy | Redeploy the previous image |
| Next: resource load summaries | `getGanttAction` returns the interval summary plus day cells for the visible range; Gantt strip and heatmap read the summary (with the studio session) | None | Load equivalence tests; staging e2e of the strip and heatmap | Redeploy the previous image |
| Next: Postgres snapshots | Load summary through `cachedCalc` with the Postgres tier | New table `schedule_calc_snapshots`, created on first use | Snapshot tests; two workers against a staging Postgres | Redeploy the previous image; `DROP TABLE schedule_calc_snapshots` is optional and safe |
| Next: performance profile | Profile chosen per schedule and device (with the studio session) | None | Staging e2e at 500 and 5,000 tasks | Redeploy the previous image |

For every release: build through `~/.local/lib/host-guard/safe-build.sh`;
test on a staging copy or synthetic data, never on `pm-tu-pgdata`;
restart the live stack with `--pull never`; afterwards check the health page,
open the largest project, and compare its finish date, critical path and
resource peaks with the values recorded before the deploy. A result that
differs is a rollback, not a fix-forward.

## 13. After rebasing on release I, and coordination

**Engines on release I (part-day dates).** Same runner, 5 runs,
milliseconds median / p95:

| Stage | 500 | 5,000 | 25,000 |
|---|---|---|---|
| CPM input (calendar counting) | 0.6 / 1.0 | 2.9 / 6.8 | 22 / 24 |
| CPM, original sweeps (1 run) | 4.5 | 93 | 1,704 |
| CPM, graph engine (what `computeCpm` runs) | 1.1 / 1.5 | 5.5 / 7.4 | 35 / 55 |
| CPM after one edit | 0.3 / 0.3 | 0.8 / 0.8 | 2.6 / 7.2 |
| Link warnings | 65 / 70 | 116 / 158 | 299 / 360 |
| Link warnings, kept (digest only) | 3.6 / 6.3 | 22 / 23 | 113 / 115 |
| Automatic reschedule, all automatic | 66 / 70 | 158 / 178 | 595 / 723 |
| Resource load, day cells (what the Gantt gets) | 39 / 41 | 376 / 411 | 1,875 / 2,026 |
| Resource load, intervals | 15 / 23 | 101 / 128 | 396 / 439 |
| Resource load after one edit | 2.4 / 2.9 | 18 / 19 | 101 / 112 |

Server time for a 5,000-task Gantt open as wired today: CPM input 3 +
CPM 6 + link warnings 116 (22 when kept) + resource load 376 ≈ 0.5 s
(0.4 s on a repeat open), against about 7.1 s at 1.24.1.

**Full unit suite** in `pm-tu-test:local`: 1,756 passed, 3 skipped, and
4 timed out at 5 s under load (three MPXJ conversions and the seed-audit
worker race). Those four files pass on their own (60 of 60).

**Coordination (2026-12-06).**
- Landed on the shared branch: part-day dates (1.25.0), internet safety
  (1.26.0), large schedule imports (1.27.0, first numbered 1.29.0). Not yet landed: the Orion
  session's work (committed as 1.26.1, 8007505) and this branch (1.30.0,
  first numbered 1.27.0). The Orion session's `cpm.ts` and
  `working-days.ts` are final; whichever of the two lands second resolves
  those files.
- The Orion session's 1.26.1 work (first written as 1.24.2) also rewrites
  `computeCpm` (Kahn ordering) and `countWorkingDays` (512-day block
  counts). Checked against the 1.24.1 `computeCpm` on 1,600 random
  schedules (NaN lags, repeated ids, loops): identical, so both are correct.
  Whichever lands first, this branch resolves `cpm.ts` and
  `working-days.ts` on rebase, keeping the graph engine and the full index
  (the interval engine needs its by-number helpers) and keeping the Orion
  session's equivalence tests as extra checks.
- Resource load to the browser: one wire format, the Orion session's
  lossless `PackedOverallocation` (6.3 MB → under 1 MB on Orion). This
  branch does not change the Gantt payload or `gantt-view.tsx` (the studio
  session's). A load summary could follow later as a second packed version
  if the strip needs only weekly peaks plus the visible range; that is when
  the interval engine and the Postgres snapshot tier would be wired.
- The studio session keeps bars and links in the DOM/SVG, windowed, with a
  canvas minimap only; it will read `selectPerformanceProfile` later, and
  its own thresholds stay in `gantt-viewport.ts`.

## 15. Gantt studio page level: 1.27.0, 1.30.1 and 1.31.0

Studio session (`claude/xenodochial-mirzakhani-f18895`, 1.31.0 "Schedule
planning studio", live from 9a78eb7). Numbered 15 because the Orion session's
§14 (1.30.0 against 1.30.1) is on its own branch.

**Method.** Production images on a copy of live data in a staging Postgres:
`rollback-1.27.0` (production until today), `orion-1.30.1` and
`studio-1.31.0` (5db6e3c, the same app code as 9a78eb7). Projects: Orion
(PRJ-035, 5,000 real tasks) and synthetic schedules of 10,000 and 25,000
tasks. Each build runs alone with `PM_TU_WORKERS=1` in a 3 GB container.
Chromium (Playwright 1.65) runs in its own 3 GB container at 1600×900 with
reduced motion. One window: open, expand all, then scroll vertically and
sideways, hover bars, zoom (Month, Day, Quarter, Week), then one live change.
Two windows: the same, plus the second screen opened from the schedule, the
second screen hidden during a live change, and shown again. Frame times are
the gaps between animation frames, in multiples of 16.7 ms.

**One window**, median of 3 runs (range); 25,000 tasks is one run.

| Orion 5,000 | 1.27.0 | 1.30.1 | 1.31.0 |
|---|---|---|---|
| Runs completed | 1 of 3 (tab crashed; no board after 5 min) | 2 of 3 (tab crashed) | 3 of 3 |
| Ready (s) | 23.0 | 9.6 | 9.8 (9.7–12.5) |
| Gantt elements, all expanded | 7,799 | 1,462 | 1,074 |
| JS heap, all expanded (MB) | 55.6 | 39.2 | 35.7 |
| Vertical scroll frame p95 / worst (ms) | 100 / 167 | 58 (50–67) / 133 | **83 (50–83) / 183** |
| Sideways scroll frame worst (ms) | 33 | 67 (17–117) | 17 (17–117) |
| Hover frame p95 (ms), long tasks | 83, 98 | 17, 0 | 17, 0 |
| Zoom Month / Day / Quarter / Week (ms) | 2,776 / 4,078 / 3,010 / 3,521 | 200 / 191 / 208 / 196 | 135 / 152 / 178 / 177 |

| Synthetic 10,000 | 1.27.0 | 1.30.1 | 1.31.0 |
|---|---|---|---|
| Ready (s) | 38.5 (30.8–127) | 5.6 (5.3–7.1) | 5.5 (5.3–5.5) |
| Gantt elements, all expanded | 7,812 | 1,462 | 1,074 |
| JS heap, all expanded (MB) | 45.0 | 42.5 | 35.3 |
| Vertical scroll frame p95 (ms) | 33 | 33 | 33 |
| Hover frame p95 (ms), long tasks | 17, 0 | 17 (17–50), 2 | 17 (17–33), 1 |
| Zoom Month / Day / Quarter / Week (ms) | 212 / 1,302 / 303 / 300 | 185 / 213 / 262 / 162 | 111 / 146 / 114 / 233 (131–319) |

| Synthetic 25,000 (one run) | 1.27.0 | 1.30.1 | 1.31.0 |
|---|---|---|---|
| Ready (s) | not loaded in 5 min | 66.6 | 43.7 |
| JS heap, all expanded (MB) | – | 88.9 | 70.3 |
| Zoom Month / Day / Quarter / Week (ms) | – | 418 / 306 / 259 / 272 | 130 / 165 / 160 / 163 |

**Two windows** (schedule page and second screen), one run each.

| | 1.27.0 | 1.30.1 | 1.31.0 |
|---|---|---|---|
| Second screen ready, 5k / 10k / 25k (s) | – / 280 / – | 3.1 / 5.8 / 56.0 | 2.3 / 5.2 / 24.8 |
| Second screen worst scroll frame, 25k (ms) | – | 583 | 17 |
| JS heap, both windows, 5k / 10k / 25k (MB) | – | 69 / 93 / 206 | **86 / 102 / 223** |

**One live change: what it costs** (server schedule passes, and data sent
to the browser).

| | 1.30.1 | 1.31.0 |
|---|---|---|
| One window, 5k | schedule fetch 1.41 MB + page refresh 1.44 MB | page refresh 1.44 MB |
| Two windows on screen, 5k / 10k / 25k | 4 passes: 5.7 / 8.0 / 19.8 MB | 1 pass: 1.45 / 2.0 / 5.0 MB |
| Second screen hidden | fetches 1.4 / 2.0 / 4.9 MB | nothing |
| Second screen shown again | page refresh 1.4 / 2.0 / 5.0 MB | 10 KB |

The 1.31.0 counters (`window.__pmtuGanttPerf`) agree: over a whole
two-window session, including its two live changes, neither window fetched
the schedule. The
schedule window adopted the server-rendered schedule 3 times and passed it on
4 times; the second screen applied 4 copies. 1.27.0's live-change phases
recorded nothing and are left out.

**Database and server.** Viewing wrote nothing to schedule tables in any
build. The only rows were from signing in (`audit_log`, `user_sessions`,
`user_presence`), `collection_generations` counters, and the live events the
benchmark inserts itself. Server memory after a run was 1.1–1.5 GiB on
1.27.0, 1.4–2.2 GiB on 1.30.1 and 1.6–2.1 GiB on 1.31.0. At 5,000 to 25,000
tasks, 1.27.0 kept the server busy for over a minute at a time: Postgres
cancelled connections that could not finish signing in within 60 s.

**Found while measuring.**
1. *1.31.0 regression.* The Gantt now adopts the schedule from each page
   refresh (5db6e3c), and it rebuilds rows and the link index even when
   nothing changed: 200–430 ms at 5,000 to 10,000 tasks. A refresh that
   lands during a scroll makes the long tasks behind the worse vertical
   scroll at 5,000 (the run whose refresh landed elsewhere scrolled at
   50 ms p95). 1.30.1 ignored refreshed props, so it skipped this cost but
   fetched the schedule again on every live change. Fixed in 1.32.1
   (provisional number):
   - The window compares the refreshed props with what it shows
     (`sameData`). For 25,000 raw task rows of 70 fields, that takes
     about 100–170 ms, against a rebuild of seconds.
   - It keeps the per-render props (packages, calendar, milestones) as
     the same objects when unchanged, so the line and link memos keep
     their results.
   - It tells the second screen, through a `fresh` message naming the
     snapshot both windows hold, that its schedule is still current.
   - New counters: `serverSnapshotsUnchanged` and `freshApplied`.
   - Page-level re-measure: pending an image build.
2. *Heap with two windows* is 9–17 MB higher on 1.31.0 (overview strip,
   link index, second copy of the snapshot). It is lower with one window.
3. *Opening 25,000 tasks re-renders the page about 4 times* (22.7 MB of
   refreshes), with the same bytes on 1.30.1 and 1.31.0, so this is older.
   Likely the live stream reconnects while the single worker is busy, and
   each reconnect asks for a refresh.
4. *Schedule hidden after a reload under load* (e2e `task-split`, also on
   1.30.1). The whole page stays in React's hidden streamed segment for over
   30 s, and a later client render leaves a second, hidden copy of every bar.
5. *Browser tab crashes at 5,000* under the 3 GB limit, over four runs per
   build (three one-window, one two-window): 1.27.0 crashed twice and once
   had no board after 5 minutes; 1.30.1 crashed once; 1.31.0 never did.

**Checks on 1.31.0.** Full unit suite in `pm-tu-test:local` on 9a78eb7: 238
files pass and 1 is skipped. Two files whose workers were killed under a 4 GB
cap passed on their own. tsc shows only the 20 known test-file errors.
Twenty e2e specs ran on the deploy image: 19 pass, and `gantt-studio` was
flaky (5 of 5 in this session). `import-display` passes all 10 files without
screenshots; its screenshots date from 1.2.0 and fail the same way on 1.30.1.

## 16. Opening a large schedule, and the Gantt shown twice (1.45.1)

Lamarr session (`claude/amazing-lamarr-b801a9`). Measured on 1.32.1
(3d1dc88), then rebased onto 1.39.1 (2f8ccb2) as 1.45.1, a provisional
number: the release takes the next free patch number when it lands. This
corrects §15 items 3 and 4: neither came from the live stream. During an
open there was no `router.refresh()` and no live resync.

**Method.** Production images on the staging copy (`pmtu_lamarr` on
`pm-tu-studio-pg`), `PM_TU_WORKERS=1`, 3 GB container. Headless Chromium at
1600×900 opens the synthetic 25,000-task schedule once and records every
document, RSC request and server action with its size. Once the board is
ready it waits 25 s, moves the mouse once (the first activity of a minute)
and records 40 s more. `task-split` runs 4 times (`--repeat-each=4
--retries=0 --workers=2`) against the image on a fresh copy of the staging
data, the load under which it failed.

**Cause 1: full prefetches.** The sidebar (8 links), the project tabs (14),
the tasks view switcher (7) and the settings tiles used `<Link prefetch>`.
That is a *full* prefetch: the request has no `Next-Router-Prefetch`
header, so the server renders the whole page. With `staleTimes` `dynamic: 0`
and `static: 0` (next.config.ts) a prefetched page expires the moment it
lands, the router prunes it at the next prefetch, and a click fetches the
page again. So every full prefetch was thrown away, and nothing de-duplicated
them: the 25,000-task schedule and task pages were each prefetched twice.
They start while the 5 MB document is still streaming and queue on the same
worker. Fix: the default prefetch, which stops at the page's loading
skeleton (a few hundred bytes). `src/lib/no-full-prefetch.test.ts` fails on
any `<Link prefetch>` that is not `{false}`.

**Cause 2: the keep-alive action.** `IdleTimeout` slid the session cookie
with a server action on the first activity of each minute. When a server
action sets a cookie, Next.js marks the path revalidated and the reply
carries a fresh render of the whole current page. On the 25,000-task
schedule that was 5.15 MB and 7.5 s of the worker, once a minute while
someone works. It is now `POST /api/auth/touch`, a route with the same
expiry rule (`slidSessionExpiry`: `now + min(2 × idle, remaining + idle)`),
401 for a revoked or expired session and 403 for a cross-site request. The
client reads the reply body, or Chrome never finishes the request. The Orion
audit found the same cost on its own (1.46 MB and about 2 s of CPU at 5,000
tasks; its fb8538c is folded in here). `e2e/session-touch.spec.ts` covers
sliding, the once-a-minute throttle, the idle warning, sign-out, the revoked
cookie and the cross-site refusal. Its idle test fakes the clock and jumps 29
minutes; it first waits until no code chunk is loading, because a jump while
one loads fires webpack's two-minute load timeout (a `ChunkLoadError` and
"Something broke" on the production build, 1.39.1 included).

**Cause 3: the Gantt shown twice after a reload.** React streams the page
into a hidden `<div hidden id="S:n">` and an inline script (`$RC`) reveals
it. React 19.2 throttles reveals: a boundary that completes within 300 ms of
the previous reveal waits for it (`$RT + 300`, by `setTimeout`). On a reload
the small boundaries reveal at the first frame, and the page boundary lands
25–40 ms later, so it waits. Meanwhile `MentionDirectoryProvider` (in the
`(app)` layout, around every page) runs `mentionDirectoryAction()` on mount
and set its state to the new array even when nobody changed. A new context
value is an update to every boundary still waiting, and React then renders
that boundary on the client instead of hydrating it: the client copy is
shown while the server copy stays in the hidden segment until `$RV` runs.
With the worker busy (prefetches, a slow stream), that window lasts seconds,
and `task-split` finds two of every bar (Playwright strict mode). Fix: keep
the previous array when the new one holds the same data (`sameData`, from
1.32.1), and sort the directory by name then id so the order never changes.
That piece shipped first, in 1.39.0 (0fcfbcd), after `schedule-print` failed
on it every run; 1.45.1 adds nothing more there.

**Cause 4: the bar menu closed by itself** (the rest of `task-split`'s
flakiness, older than these fixes: seen on 1.32.0 too). The bar's right-click
menu closed on any `scroll` anywhere. The test right-clicks about a second
after the page loads; then the saved-views and what-if replies arrive, the
timeline gets narrower, and the browser moves the chart pane by itself
(1,190 → 781 px, no script involved). That scroll event closed the menu
before the click on "Split here". Fix: the menu closes on the wheel, a
touch-drag, the page itself scrolling, a resize or Escape, not on the
Gantt's own panes moving; it keeps the task and day it was opened on.
`task-split` now scrolls the chart pane from code with the menu open and
expects it to stay.

**Results** (25,000-task synthetic schedule, one open on a freshly started
server; the 1.32.0 row is from the same probe earlier in the day).

| Opening the schedule | 1.32.0 | 1.32.1 | 1.32.1 + fixes |
|---|---|---|---|
| Ready (s) | 76.1 | 55.4 | 26.6 (14.2 with warm caches) |
| HTML document | 5.25 MB | 5.25 MB | 5.24 MB |
| Full page prefetches | 26, 23.4 MB | 29, 30.7 MB | **0** |
| of which the schedule page | 2 × 5.14 MB | 2 × 5.14 MB | 0 |
| Default prefetches (to the skeleton) | 4, under 1 KB | 4, under 1 KB | 33, 21 KB |
| First mouse move (keep-alive) | not measured | server action: 5.15 MB, 7.5 s | `POST /api/auth/touch`, a few bytes |

| `task-split`, 4 runs, `--workers=2` | Passed | Failures |
|---|---|---|
| 1.32.0, first set | 2 of 4 | 2 doubled bars |
| 1.32.0, second set | 0 of 4 | 3 doubled bars, 1 menu closed |
| 1.32.1 | 1 of 4 | 2 doubled bars, 1 import wizard stuck for 5 min |
| 1.32.1 + fixes, without the menu fix | 3 of 4 | 1 menu closed (none doubled in 20 runs, incl. 16 with the probe) |
| 1.45.1 (on 1.39.1), two sets | 4 of 4, then 4 of 4 | none |

On the same image `session-touch` passes 12 of 12 (its three tests, 4 times each).

**Also seen, not changed.**
1. Signing in gives 12 hours (30 days with "remember me"), but the first
   keep-alive, a minute into activity, shortens it to 60 minutes after the
   last activity. The old action did the same; 1.45.1 keeps that rule.
2. On 1.32.1 one `task-split` run hung for 5 minutes on the import wizard's
   Mapping step with "Next" disabled, although the server finished the
   preview in 5 ms. The button waits on a React transition, and React 19
   ties overlapping async transitions together, so any slow server action
   on the page (such as the old keep-alive render) holds it.

## 17. Task list, board and pickers on large projects (1.47.0)

Measured with jiti on real staging rows (Orion, 5,000 tasks; a 25,000-task
copy), Node on the host. In a browser (e2e `task-lists-large` on the 1.47.0
image, one worker, a copy of staging): Orion's list ready in 2.2 s and its
board in 1.9 s; a title saved in another tab reached the open list as one
63 KB action reply, with no page refresh of the list.

| Step | Before, 5,000 | Before, 25,000 | After, 5,000 | After, 25,000 |
|---|---|---|---|---|
| Waiting on text per redraw (a `Map` of the project built per row) | 2,142 ms | 93,470 ms | 6 ms all rows, 0 ms for the ~40 drawn | 36 ms / 0.1 ms |
| Predecessor names (table) via `tasks.find` per link | 129 ms | 3,852 ms | in the 6 ms above | in the 36 ms above |
| Board parent name via `tasks.find` per card | 111 ms | 2,180 ms | `Map` | `Map` |
| Rows drawn | 5,000 | 25,000 | ~40 (lists over 200 rows) | ~40 |
| Live update after one save, per open list | 9.8 MB action + 9.8 MB `router.refresh` | 49 MB × 2 | 3.2 KB up, 55 KB down | 3.3 KB up, 210 KB down |
| First load of the list's tasks (JSON size) | 9.83 MB | 49.2 MB | 5.53 MB packed | 27.3 MB packed |

**How the live update works** (`task-sync.ts`). Tasks are split into 256
buckets by a hash of the id. The browser sends one check value per bucket;
`syncProjectTasksAction` returns the tasks of the buckets that differ, and
the browser swaps those buckets. Check values hash a canonical form (keys
sorted, null and missing alike), so key order and packed rows never count
as a change; any change to any field does. Cost: 48 ms server time per
call on Orion (230 ms at 25,000), 3 ms in the browser after the first
time (51 ms on Orion, 250 ms at 25,000, spread over idle time).
The list and board set `data-live-task-rows`, so saves to tasks
(`entityType: "task"`) skip their `router.refresh`; workload and network
keep it (their pages build people and the critical path on the server;
1.48.0 drops it there too, §18.3).

**Packed rows.** `packTasks` drops null fields and names them once;
`unpackTasks` puts them back (31–37 ms on Orion in the browser, about what
parsing the dropped 4.3 MB cost).

**Drawn rows** (`use-virtual-rows.ts`). Rows are measured as drawn; others
count as the average so far. The visible span moves in 240 px steps with
900 px drawn above and below. Lists up to 200 rows (board columns up to
120 cards) draw everything, so Ctrl+F works on ordinary projects; the new
Find box covers long ones. A row being edited unmounts if scrolled far away.

**Pickers.** Native selects of every task became `TaskPicker` (type to
search, 50 shown) in New task (parent), timesheets (new and edited rows),
procurement packages, purchase orders (create and edit) and document task
links (one select per document before). Interface links already cap their
list at 80 matches.

## 18. Worker memory, per-project reloads, live Workload and Network, lighter Gantt load (1.48.0)

Four changes, each measured before and after with the same scripts: jiti
on the host's Node 22 against scratch copies of the live and staging
databases (on `pm-tu-studio-pg`) and the engine fixtures, the "before"
side running `git archive` of the previous commit. Every output compared
was identical (`util.isDeepStrictEqual`, so NaN, −0 and key sets count).

### 18.1 What a worker holds

| Measure | Live copy, before | Live copy, after | Staging copy (41,083 live tasks), before | after |
|---|---|---|---|---|
| Rows held in RAM (heap after GC) | 615 MiB | 17 MiB | 523 MiB | 169 MiB (86 heap + 83 byte copies outside it) |
| Probe process RSS | 1,370 MiB | 137 MiB | 1,095 MiB | 606 MiB |
| First request loading SQL rows | 2,242 ms | 78 ms | 2,060 ms | 1,578 ms |
| Boot | 4,974 ms | 1,522 ms | 4,059 ms | 5.0–5.8 s (this first boot also renumbers stored order once) |

- **Deleted projects stay in SQL.** `rowOutOfRamSql` leaves a deleted
  project's tasks, schedule rows and their children out of the load
  (`DELETED_PROJECT_ROWS_OUT`). Their SQL rows are never touched (md5 of
  every row checked before and after); there is no project restore, and the
  older boot fix-up already marks such tasks deleted. Kept rows keep their
  stored `sort_order` as `synced.pos`, so nothing is rewritten until the
  first boot renumbers them once (one batched UPDATE per collection).
- **Compact rows.** Rows are built from one template per spec (same keys in
  the same order, cloned from a `JSON.parse` object so V8 keeps the fast
  layout instead of dictionary mode), and short repeated strings (status,
  ids, calendar names, up to 64 characters) are interned per load.
- **Byte copies of wide JSON.** The last-saved JSON per row (`synced`) was
  a string; any character above U+00FF (an en dash in a name) made V8 keep
  it two bytes per character. Those are now kept as unpooled UTF-8 buffers
  and compared by bytes; ASCII/Latin-1 stays a string. A test touches and
  flushes rows with wide titles and checks that no audit entry appears
  (`ram-scope.test.ts`).

### 18.2 Per-project generations

Saves bump `key@projectId` counters next to the per-collection one
(`collection_generations`, one `INSERT … ON CONFLICT` for all keys of a
flush). Another worker reads the project counters of the stale collections
in one query and reloads only the projects that changed (up to 12; more, a
row with no project, or anything it cannot prove falls back to a full
reload). Boot bumps a `key@` counter so every worker reloads in full after a
restart, which may rewrite rows anywhere.

Two worker processes on the staging copy (one saving, one reading):

| After another worker saves | Before (full reload) | After |
|---|---|---|
| One task in a 712-task project | 1,554 ms | 70 ms |
| One task in the 25,000-task project | 1,554 ms | 984 ms |

Checked each time: other projects keep the same row objects, RAM order
equals SQL order, the saved JSON matches, links are present, and the next
flush writes nothing.

### 18.3 Workload and Network

Both pages now use `useLiveTaskList(…, { ownsRefresh: true })` (1.47.0's
bucket sync), so a save to a task updates the rows without a
`router.refresh` of the page (9.8 MB for Orion before). They still refresh
once when a synced task names something the server-built lookups lack:
an assignee outside the team (Workload's capacity rows) or a calendar no
task used (Network's critical path calendars), via `useRefreshForUnknown`.
Not measured in a browser: e2e image runs were on hold.

### 18.4 Gantt resource load and link warnings

`getGanttAction` builds the load with the interval engine
(`intervalOverallocation`, §5) and sends its overview: per resource the
peak, per week the worst day, names, task lists and overtime weeks, packed
as `packed: 2` (`overallocation-pack.ts`). The load strip, resources
drawer and import page read it through `resourcePeaks`, `weeklyLoad`,
`loadCellCount` and `loadResourceName`, which answer from the overview
exactly as from day cells. Nothing in the browser read the day cells or the
over-allocated day list. The master Gantt (org-wide load, folded resources)
still builds day cells on the server but sends only the overview
(`withoutDayCells`). `GANTT_SYNC_VERSION` is 2, so a pop-out from an older
build ignores the new windows until reloaded.

Engine fixtures (median; browser = `JSON.parse` + unpack + peaks + weeks):

| Fixture | Server before | after | Payload before | after | Browser before | after |
|---|---|---|---|---|---|---|
| 500 tasks | 67 ms | 20 ms | 399 KB | 53 KB | 18 ms | 0.9 ms |
| 5,000 tasks | 526 ms | 110 ms | 3,149 KB | 369 KB | 103 ms | 7.7 ms |
| 10,000 tasks | 997 ms | 205 ms | 5,078 KB | 601 KB | 141 ms | 11.7 ms |
| 25,000 tasks | 2,257 ms | 479 ms | 8,373 KB | 1,176 KB | 227 ms | 26.5 ms |
| 5 assignments/task, 40% contoured | 1,175 ms | 466 ms | 6,760 KB | 836 KB | 150 ms | 11.8 ms |

All 22 matrix rows up to 25,000 tasks read identically, as do 300 random
projects with contours, typed days and overtime over weekly caps
(`load-overview.test.ts`). Staging Orion: 253 → 73 ms, 1,078 → 536 KB.

**Link warnings and automatic scheduling.** Most of a link-warning pass
was the working-day axis stepping through every calendar day with a
`Date` and `toISOString`, plus the engine's own next-day and date checks.
The axis now steps by day number with an exact formatter (checked against
`Date` for every day of years 0000–9999), keeping its own exception rule
(the last entry for a day wins); odd stored dates and years outside
0000–9999 take the old steps. `nextDay` and `validIso` in
`auto-schedule.ts` use the same shortcut for real days.

| Data | Link warnings before | after | Automatic scheduling before | after |
|---|---|---|---|---|
| Fixture, 500 tasks | 65 ms | 13 ms | 5 ms | 4 ms |
| Fixture, 5,000 tasks | 114 ms | 47 ms | 42 ms | 30 ms |
| Fixture, 25,000 tasks | 304 ms | 226 ms | 247 ms | 174 ms |
| Staging Orion, 5,000 tasks | 101 ms | 44 ms | 39 ms | 26 ms |
| Staging, 10,000 tasks | 131 ms | 64 ms | 83 ms | 60 ms |
| Staging, 25,000 tasks | 240 ms | 160 ms | 219 ms | 158 ms |

Identical results on every staging and live project and every fixture,
with and without a project start and status date that make the axis walk
back; `calendar-index-engines.test.ts` (engines on the 1.24.1 calendar
code) and `working-days-steps.test.ts` pass.

### 18.5 Left as they were

- The kept link-warning answer is still keyed by hashing its input (24 ms
  at 5,000 tasks, 111 ms at 25,000). A per-project version would need every
  input's generation (tasks, calendars, contracts, project settings) and
  the clock (part-day status moments), so the hash stays.
- The first open after an edit still runs a whole link-warning pass; it is
  not incremental.
- A full reload (after a boot, or more than 12 projects changed) costs what
  it did.
