/**
 * Critical path on a compact dependency graph, full and incremental.
 *
 * `computeCpm` (cpm.ts) defines the mathematics: forward and backward
 * passes over FS / SS / FF / SF links with lag, constraints, deadlines,
 * As Late As Possible, total and free float, and what happens to tasks in
 * or after a loop of links. This module gives the same answers, value for
 * value (the equivalence tests compare every field on random schedules),
 * with a better shape for large projects:
 *
 * - The graph is built once into flat arrays (predecessors and successors
 *   by node number) and ordered with Kahn's algorithm, so a full pass is
 *   linear in tasks plus links instead of repeated sweeps over every task.
 * - `updateCpm` takes the previous state and the tasks that changed, and
 *   recalculates only what those changes can reach: the changed tasks'
 *   successors (early dates), their predecessors (late dates), and the
 *   float of the tasks around them. When a change can move the project
 *   finish, which every late date depends on, it runs the full backward
 *   pass, so the result is always the full result. A change to the set of
 *   tasks or to any link rebuilds the graph first.
 * - Tasks on different calendars (1.32.0) meet through dates
 *   (cpm-calendars.ts): each task's offsets count working days on its own
 *   calendar, a link converts its predecessor's date to the successor's
 *   calendar, and the project finish is read on every calendar. Tasks on
 *   one calendar do plain arithmetic, exactly as before.
 *
 * - Summaries (1.57) take no part in the passes: hidden steps carry their
 *   links and their results are rolled up from the tasks under them
 *   (cpm-summary.ts). Finished tasks have no float and are never critical.
 *
 * Pure: no stores, no I/O.
 */
import type { CpmLink, CpmOptions, CpmResult, CpmTask } from "@/lib/schedule/cpm";
import { cpmCalendarGroups, cpmCalendarKey, type CpmCalendarSet } from "@/lib/schedule/cpm-calendars";
import { expandSummaries, isHiddenStep, rollUpSummary } from "@/lib/schedule/cpm-summary";
import { expandElapsedCpm } from "@/lib/schedule/elapsed";

type LinkCode = 0 | 1 | 2 | 3; // FS, SS, FF, SF

const CODE: Record<string, LinkCode> = { FS: 0, SS: 1, FF: 2, SF: 3 };

// --- the rules (as computeCpm) ----------------------------------------------

/** As `computeCpm`'s `dur`: a part-day task (1.25) takes less than a day; anything else at least one. */
function durOf(t: CpmTask): number {
  if (t.milestone) return 0;
  const d = t.duration_days;
  return d > 0 && d < 1 ? d : Math.max(1, d);
}

function constraintOf(t: CpmTask) {
  const type = (t.constraint?.type ?? "ASAP").toUpperCase();
  const offset = t.constraint?.offset;
  const hasOffset = offset != null && Number.isFinite(offset);
  return { type, offset: hasOffset ? Number(offset) : null };
}

function clampEarlyStart(t: CpmTask, start: number, d: number) {
  if (t.pin != null && Number.isFinite(t.pin)) {
    const pin = Number(t.pin);
    // A milestone with no time sits anywhere on its day: after the work that finishes that day.
    return t.milestone && Number.isInteger(pin) ? Math.min(Math.max(start, pin), pin + 1) : pin;
  }
  const { type, offset } = constraintOf(t);
  if (offset == null) return start;
  if (type === "SNET") return Math.max(start, offset);
  if (type === "MSO") return offset;
  if (type === "FNET") return Math.max(start, offset - d);
  if (type === "MFO") return offset - d;
  return start;
}

function clampLateFinish(t: CpmTask, finish: number, d: number) {
  const { type, offset } = constraintOf(t);
  if (offset == null) return finish;
  if (type === "SNLT") return Math.min(finish, offset + d);
  if (type === "FNLT") return Math.min(finish, offset);
  if (type === "MSO") return offset + d;
  if (type === "MFO") return offset;
  return finish;
}

function rawLinks(t: CpmTask): CpmLink[] {
  return t.links ?? (t.depends_on ?? []).map((id) => ({ id }));
}

function lagOf(l: CpmLink): number {
  return Number.isFinite(l.lag) ? Number(l.lag) : 0;
}

// --- graph ------------------------------------------------------------------

export type CpmGraph = {
  /** Node number → task id (each id once; the last row with an id wins, as in computeCpm). */
  ids: string[];
  node: Map<string, number>;
  task: CpmTask[];
  dur: Float64Array;
  /** Predecessor links by node: predNode[predStart[n] .. predStart[n + 1]). */
  predStart: Int32Array;
  predNode: Int32Array;
  predType: Uint8Array;
  predLag: Float64Array;
  succStart: Int32Array;
  succNode: Int32Array;
  succType: Uint8Array;
  succLag: Float64Array;
  /** Forward order (Kahn); nodes in or after a loop are not in it. */
  order: Int32Array;
  /** Position in `order`, −1 when not scheduled forward. */
  rank: Int32Array;
  /** Backward order (Kahn on successors); nodes in or before a loop are not in it. */
  backOrder: Int32Array;
  backRank: Int32Array;
  /** ALAP nodes, in task-row order. */
  alap: Int32Array;
  /** Input rows → node, so results come back in input order (duplicates included). */
  rows: Int32Array;
  /** The rows as given (before elapsed lags became steps, 1.36). */
  source: readonly CpmTask[];
  /** The origin date offsets count from (calendars need it), null when not given. */
  origin: string | null;
  /**
   * Calendar group by node and the conversions between groups (1.32.0);
   * null when every task is on one calendar (plain arithmetic).
   */
  cal: { group: Int32Array; set: CpmCalendarSet } | null;
  /** Finished tasks (1.57), by node. */
  done: Uint8Array;
  /** Summary nodes and the tasks under each (1.57). */
  summaries: { node: number; leaves: readonly string[] }[];
  /** Hidden steps: elapsed lags (1.36) and summaries' links (1.57). */
  hidden: number[];
  /** Rows and hidden steps, as the graph was built from them. */
  expanded: readonly CpmTask[];
};

/**
 * The graph for these tasks (see the file comment). An elapsed lag (1.36)
 * adds a hidden step node after the tasks (lib/schedule/elapsed.ts); results
 * come back for the input rows only.
 */
export function buildCpmGraph(input: readonly CpmTask[], opts?: CpmOptions): CpmGraph {
  const plan = expandSummaries(input);
  const tasks = expandElapsedCpm(plan.tasks);
  const node = new Map<string, number>();
  const ids: string[] = [];
  const task: CpmTask[] = [];
  for (const t of tasks) {
    let n = node.get(t.id);
    if (n == null) {
      n = ids.length;
      node.set(t.id, n);
      ids.push(t.id);
      task.push(t);
    } else {
      task[n] = t;
    }
  }
  const count = ids.length;
  const dur = new Float64Array(count);
  for (let n = 0; n < count; n++) dur[n] = durOf(task[n]!);

  // Predecessors (links to unknown tasks and to itself are dropped).
  const predCount = new Int32Array(count + 1);
  const linkLists: CpmLink[][] = new Array(count);
  for (let n = 0; n < count; n++) {
    const own = rawLinks(task[n]!).filter((l) => node.has(l.id) && l.id !== ids[n]);
    linkLists[n] = own;
    predCount[n + 1] = own.length;
  }
  const predStart = new Int32Array(count + 1);
  for (let n = 0; n < count; n++) predStart[n + 1] = predStart[n]! + predCount[n + 1]!;
  const links = predStart[count]!;
  const predNode = new Int32Array(links);
  const predType = new Uint8Array(links);
  const predLag = new Float64Array(links);
  const succCount = new Int32Array(count + 1);
  for (let n = 0; n < count; n++) {
    let k = predStart[n]!;
    for (const l of linkLists[n]!) {
      const p = node.get(l.id)!;
      predNode[k] = p;
      predType[k] = CODE[l.type ?? "FS"] ?? 0;
      predLag[k] = lagOf(l);
      succCount[p + 1]! += 1;
      k += 1;
    }
  }
  const succStart = new Int32Array(count + 1);
  for (let n = 0; n < count; n++) succStart[n + 1] = succStart[n]! + succCount[n + 1]!;
  const succNode = new Int32Array(links);
  const succType = new Uint8Array(links);
  const succLag = new Float64Array(links);
  const fill = succStart.slice(0, count);
  for (let n = 0; n < count; n++) {
    for (let k = predStart[n]!; k < predStart[n + 1]!; k++) {
      const p = predNode[k]!;
      const at = fill[p]!++;
      succNode[at] = n;
      succType[at] = predType[k]!;
      succLag[at] = predLag[k]!;
    }
  }

  // Kahn forward (a node is ready when every predecessor link is), then backward.
  const order = kahn(count, predStart, succStart, succNode);
  const rank = new Int32Array(count).fill(-1);
  order.forEach((n, i) => (rank[n] = i));
  const backOrder = kahn(count, succStart, predStart, predNode);
  const backRank = new Int32Array(count).fill(-1);
  backOrder.forEach((n, i) => (backRank[n] = i));

  const alap: number[] = [];
  const seenAlap = new Set<number>();
  for (const t of tasks) {
    const n = node.get(t.id)!;
    // computeCpm reads ALAP off each row (and the late dates off the id).
    if (constraintOf(t).type === "ALAP" && !t.done && t.pin == null && !seenAlap.has(n)) {
      seenAlap.add(n);
      alap.push(n);
    }
  }
  const origin = opts?.origin ? opts.origin.slice(0, 10) : null;
  return {
    ids,
    node,
    task,
    dur,
    predStart,
    predNode,
    predType,
    predLag,
    succStart,
    succNode,
    succType,
    succLag,
    order,
    rank,
    backOrder,
    backRank,
    alap: Int32Array.from(alap),
    rows: Int32Array.from(input.map((t) => node.get(t.id)!)),
    source: input,
    origin,
    cal: cpmCalendarGroups(task, origin),
    done: Uint8Array.from(task, (t) => (t.done ? 1 : 0)),
    summaries: [...plan.leaves].map(([id, leaves]) => ({ node: node.get(id)!, leaves })),
    hidden: ids.flatMap((id, n) => (isHiddenStep(id) ? [n] : [])),
    expanded: tasks,
  };
}

/** Kahn's algorithm: `inStart` gives each node's in-degree, `outStart/outNode` its out-links. */
function kahn(count: number, inStart: Int32Array, outStart: Int32Array, outNode: Int32Array): Int32Array {
  const indeg = new Int32Array(count);
  for (let n = 0; n < count; n++) indeg[n] = inStart[n + 1]! - inStart[n]!;
  const out = new Int32Array(count);
  let head = 0;
  let tail = 0;
  for (let n = 0; n < count; n++) if (indeg[n] === 0) out[tail++] = n;
  while (head < tail) {
    const n = out[head++]!;
    for (let k = outStart[n]!; k < outStart[n + 1]!; k++) {
      const s = outNode[k]!;
      if (--indeg[s]! === 0) out[tail++] = s;
    }
  }
  return out.slice(0, tail);
}

// --- state ------------------------------------------------------------------

export type CpmState = {
  graph: CpmGraph;
  /** Forward pass, before ALAP (NaN = not scheduled forward). */
  es0: Float64Array;
  ef0: Float64Array;
  /** Backward pass (NaN = not scheduled backward). */
  ls: Float64Array;
  lf: Float64Array;
  /** After ALAP. */
  es: Float64Array;
  ef: Float64Array;
  hasEs: Uint8Array;
  hasLs: Uint8Array;
  /** The project finish read on each calendar group (one entry without calendars). */
  projectEnd: Float64Array;
  projectEndFinal: Float64Array;
  /** Results by node. */
  byNode: CpmResult[];
  /** Results in input-row order (what computeCpm returns). */
  results: CpmResult[];
  /** How the last calculation ran (for tests and benchmarks). */
  stats: { mode: "full" | "incremental" | "rebuild"; forward: number; backward: number; results: number };
};

/**
 * A predecessor's start (SS, SF) or finish (FS, FF) read on the successor's
 * calendar: the same number when both are on one calendar.
 */
function predDate(g: CpmGraph, p: number, n: number, type: number, pS: number, pF: number): number {
  const fromStart = type === 1 || type === 3;
  const cal = g.cal;
  if (!cal) return fromStart ? pS : pF;
  const a = cal.group[p]!;
  const b = cal.group[n]!;
  if (a === b) return fromStart ? pS : pF;
  return fromStart ? cal.set.start(a, b, pS) : cal.set.finish(a, b, pF);
}

/**
 * The latest start (SS, SF) or finish (FS, FF) of predecessor `p` that keeps
 * successor `s` at `late` (its date less the lag, on its own calendar).
 */
function predLatest(g: CpmGraph, p: number, s: number, type: number, late: number): number {
  const cal = g.cal;
  if (!cal) return late;
  const a = cal.group[s]!;
  const b = cal.group[p]!;
  if (a === b) return late;
  return type === 1 || type === 3 ? cal.set.backStart(a, b, late) : cal.set.backFinish(a, b, late);
}

function endFor(g: CpmGraph, ends: Float64Array, n: number): number {
  return ends[g.cal ? g.cal.group[n]! : 0]!;
}

function forwardAt(g: CpmGraph, st: CpmState, n: number): number {
  const d = g.dur[n]!;
  let start = 0;
  for (let k = g.predStart[n]!; k < g.predStart[n + 1]!; k++) {
    const p = g.predNode[k]!;
    const lag = g.predLag[k]!;
    const type = g.predType[k]!;
    const at = predDate(g, p, n, type, st.es0[p]!, st.ef0[p]!);
    const req = type === 1 ? at + lag : type === 2 ? at + lag - d : type === 3 ? at + lag - d : at + lag;
    start = Math.max(start, req);
  }
  return clampEarlyStart(g.task[n]!, start, d);
}

function backwardAt(g: CpmGraph, st: CpmState, n: number): number {
  const d = g.dur[n]!;
  let finish = endFor(g, st.projectEnd, n);
  for (let k = g.succStart[n]!; k < g.succStart[n + 1]!; k++) {
    const s = g.succNode[k]!;
    if (g.done[s]) continue;
    const sS = st.ls[s]!;
    const sF = st.lf[s]!;
    const lag = g.succLag[k]!;
    const type = g.succType[k]!;
    const req =
      type === 1
        ? predLatest(g, n, s, type, sS - lag) + d
        : type === 2
          ? predLatest(g, n, s, type, sF - lag)
          : type === 3
            ? predLatest(g, n, s, type, sF - lag) + d
            : predLatest(g, n, s, type, sS - lag);
    finish = Math.min(finish, req);
  }
  const t = g.task[n]!;
  finish = clampLateFinish(t, finish, d);
  if (t.deadline != null && Number.isFinite(t.deadline)) finish = Math.min(finish, Number(t.deadline));
  return finish;
}

function maxEf(values: Float64Array, has: Uint8Array): number {
  // computeCpm: Math.max(0, ...ef) over scheduled tasks (NaN wins, as in Math.max).
  let m = 0;
  for (let n = 0; n < values.length; n++) {
    if (!has[n]) continue;
    const v = values[n]!;
    if (Number.isNaN(v)) return NaN;
    if (v > m) m = v;
  }
  return m;
}

/**
 * The project finish on each calendar group: the latest early finish of any
 * task, read on that calendar (`maxEf` when there is one calendar).
 */
function projectEnds(g: CpmGraph, values: Float64Array, has: Uint8Array): Float64Array {
  const cal = g.cal;
  if (!cal) return Float64Array.of(maxEf(values, has));
  const count = cal.set.count;
  const own = new Float64Array(count).fill(-Infinity);
  for (let n = 0; n < values.length; n++) {
    if (!has[n]) continue;
    const v = values[n]!;
    if (Number.isNaN(v)) return new Float64Array(count).fill(NaN);
    const k = cal.group[n]!;
    if (v > own[k]!) own[k] = v;
  }
  const out = new Float64Array(count);
  for (let c = 0; c < count; c++) {
    let m = 0;
    for (let k = 0; k < count; k++) {
      const v = own[k]!;
      if (v === -Infinity) continue;
      const x = k === c ? v : cal.set.finish(k, c, v);
      if (x > m) m = x;
    }
    out[c] = m;
  }
  return out;
}

function sameEnds(a: Float64Array, b: Float64Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function applyAlap(g: CpmGraph, st: CpmState) {
  st.es.set(st.es0);
  st.ef.set(st.ef0);
  for (let n = 0; n < st.hasEs.length; n++) st.hasEs[n] = g.rank[n]! >= 0 ? 1 : 0;
  for (const n of g.alap) {
    if (!st.hasLs[n]) continue;
    const lateS = st.ls[n]!;
    const lateF = st.lf[n]!;
    if (lateS < (st.hasEs[n] ? st.es[n]! : 0)) continue;
    st.es[n] = lateS;
    st.ef[n] = lateF;
    st.hasEs[n] = 1;
  }
}

/** How far a task can slip before a successor's early date moves. */
function freeAt(g: CpmGraph, st: CpmState, n: number, earlyS: number, earlyF: number): number {
  let free = Number.POSITIVE_INFINITY;
  let live = false;
  for (let k = g.succStart[n]!; k < g.succStart[n + 1]!; k++) {
    const s = g.succNode[k]!;
    if (g.done[s]) continue;
    live = true;
    const lag = g.succLag[k]!;
    const type = g.succType[k]!;
    let gap: number;
    if (st.hasEs[s]) {
      // How far this task can slip, on its own calendar, before the successor's early date moves.
      const late = predLatest(g, n, s, type, (type === 2 || type === 3 ? st.ef[s]! : st.es[s]!) - lag);
      gap = type === 1 || type === 3 ? late - earlyS : late - earlyF;
    } else {
      // A successor in a loop (no early dates): as computeCpm, on this task's own dates.
      const sS = earlyS;
      const sF = earlyF;
      gap =
        type === 1 ? sS - lag - earlyS : type === 2 ? sF - lag - earlyF : type === 3 ? sF - lag - earlyS : sS - lag - earlyF;
    }
    free = Math.min(free, gap);
  }
  if (!live) free = endFor(g, st.projectEndFinal, n) - earlyF;
  return Number.isFinite(free) ? Math.max(0, free) : 0;
}

/**
 * A hidden step waits for the tasks it holds (1.57), so free float reads
 * through it to the real successor. Later steps first.
 */
function settleHidden(g: CpmGraph, st: CpmState) {
  if (!g.hidden.length) return;
  const settled = new Uint8Array(g.ids.length);
  const settle = (n: number) => {
    if (settled[n]) return;
    settled[n] = 1;
    for (let k = g.succStart[n]!; k < g.succStart[n + 1]!; k++) {
      const s = g.succNode[k]!;
      if (isHiddenStep(g.ids[s]!)) settle(s);
    }
    if (!st.hasEs[n]) return;
    const free = freeAt(g, st, n, st.es[n]!, st.ef[n]!);
    st.es[n]! += free;
    st.ef[n]! += free;
  };
  for (const n of g.hidden) settle(n);
}

function resultAt(g: CpmGraph, st: CpmState, n: number): CpmResult {
  const earlyS = st.hasEs[n] ? st.es[n]! : 0;
  const earlyF = st.hasEs[n] ? st.ef[n]! : earlyS + 1;
  // Finished work has no float and is not critical, as in Project.
  if (g.done[n]) {
    return { id: g.ids[n]!, es: earlyS, ef: earlyF, ls: earlyS, lf: earlyF, slack: 0, freeFloat: 0, critical: false };
  }
  const lateS = st.hasLs[n] ? st.ls[n]! : earlyS;
  const lateF = st.hasLs[n] ? st.lf[n]! : earlyF;
  const slack = lateS - earlyS;
  const freeFloat = freeAt(g, st, n, earlyS, earlyF);
  return { id: g.ids[n]!, es: earlyS, ef: earlyF, ls: lateS, lf: lateF, slack, freeFloat, critical: slack <= 0 };
}

/** Summaries' results from the tasks under them; unchanged ones keep their object. */
function rollUp(g: CpmGraph, st: CpmState) {
  const cal = g.cal;
  for (const { node: n, leaves } of g.summaries) {
    const on = (leaf: string, v: number, side: "start" | "finish") => {
      if (!cal) return v;
      const a = cal.group[g.node.get(leaf)!]!;
      const b = cal.group[n]!;
      return a === b ? v : cal.set[side](a, b, v);
    };
    const r = rollUpSummary(
      g.ids[n]!,
      leaves,
      (id) => st.byNode[g.node.get(id)!]!,
      (id) => g.done[g.node.get(id)!] === 1,
      g.task[n]!.deadline,
      (leaf, v) => on(leaf, v, "start"),
      (leaf, v) => on(leaf, v, "finish")
    );
    if (!sameResult(st.byNode[n], r)) st.byNode[n] = r;
  }
}

function sameResult(a: CpmResult | undefined, b: CpmResult): boolean {
  return (
    !!a &&
    Object.is(a.es, b.es) &&
    Object.is(a.ef, b.ef) &&
    Object.is(a.ls, b.ls) &&
    Object.is(a.lf, b.lf) &&
    Object.is(a.slack, b.slack) &&
    Object.is(a.freeFloat, b.freeFloat) &&
    a.critical === b.critical
  );
}

function rowsOf(g: CpmGraph, byNode: CpmResult[]): CpmResult[] {
  const out = new Array<CpmResult>(g.rows.length);
  for (let i = 0; i < g.rows.length; i++) out[i] = byNode[g.rows[i]!]!;
  return out;
}

function emptyState(g: CpmGraph): CpmState {
  const n = g.ids.length;
  return {
    graph: g,
    es0: new Float64Array(n).fill(NaN),
    ef0: new Float64Array(n).fill(NaN),
    ls: new Float64Array(n).fill(NaN),
    lf: new Float64Array(n).fill(NaN),
    es: new Float64Array(n),
    ef: new Float64Array(n),
    hasEs: new Uint8Array(n),
    hasLs: new Uint8Array(n),
    projectEnd: new Float64Array(g.cal ? g.cal.set.count : 1),
    projectEndFinal: new Float64Array(g.cal ? g.cal.set.count : 1),
    byNode: new Array<CpmResult>(n),
    results: [],
    stats: { mode: "full", forward: 0, backward: 0, results: 0 },
  };
}

function fullBackward(g: CpmGraph, st: CpmState) {
  for (const n of g.backOrder) {
    const finish = backwardAt(g, st, n);
    st.lf[n] = finish;
    st.ls[n] = finish - g.dur[n]!;
    st.hasLs[n] = 1;
  }
  st.stats.backward += g.backOrder.length;
}

/** Full CPM: the same results as `computeCpm(tasks, opts)`, in the same order. */
export function cpmFull(tasks: readonly CpmTask[], opts?: CpmOptions & { graph?: CpmGraph }): CpmState {
  const g = opts?.graph ?? buildCpmGraph(tasks, opts);
  const st = emptyState(g);
  for (const n of g.order) {
    const start = forwardAt(g, st, n);
    st.es0[n] = start;
    st.ef0[n] = start + g.dur[n]!;
  }
  st.stats.forward = g.order.length;
  const fwd = new Uint8Array(g.ids.length);
  for (const n of g.order) fwd[n] = 1;
  st.projectEnd = projectEnds(g, st.ef0, fwd);
  fullBackward(g, st);
  applyAlap(g, st);
  st.projectEndFinal = projectEnds(g, st.ef, st.hasEs);
  settleHidden(g, st);
  for (let n = 0; n < g.ids.length; n++) st.byNode[n] = resultAt(g, st, n);
  rollUp(g, st);
  st.stats.results = g.ids.length;
  st.results = rowsOf(g, st.byNode);
  return st;
}

/** `computeCpm` on the graph engine. */
export function computeCpmFast(tasks: readonly CpmTask[], opts?: CpmOptions): CpmResult[] {
  return cpmFull(tasks, opts).results;
}

// --- change detection ---------------------------------------------------------

function sameLinks(a: CpmTask, b: CpmTask): boolean {
  const la = rawLinks(a);
  const lb = rawLinks(b);
  if (la.length !== lb.length) return false;
  for (let i = 0; i < la.length; i++) {
    const x = la[i]!;
    const y = lb[i]!;
    if (x.id !== y.id || (x.type ?? "FS") !== (y.type ?? "FS") || !Object.is(lagOf(x), lagOf(y))) return false;
    if (!Object.is(x.elapsed ?? 0, y.elapsed ?? 0)) return false;
  }
  return true;
}

/** Same calendar for the CPM (content and hours; 1.32.0). */
function sameCalendar(a: CpmTask, b: CpmTask): boolean {
  if (a.calendar === b.calendar && a.hoursPerDay === b.hoursPerDay) return true;
  return cpmCalendarKey(a) === cpmCalendarKey(b);
}

function sameInputs(a: CpmTask, b: CpmTask): boolean {
  const ca = constraintOf(a);
  const cb = constraintOf(b);
  return (
    Object.is(durOf(a), durOf(b)) &&
    ca.type === cb.type &&
    Object.is(ca.offset, cb.offset) &&
    Object.is(a.deadline ?? null, b.deadline ?? null) &&
    Object.is(a.pin ?? null, b.pin ?? null)
  );
}

/**
 * What changed between two task lists, for `updateCpm`: the ids whose
 * duration, constraint or deadline changed, and whether the graph itself
 * changed (tasks added, removed or reordered, any link changed, or a task's
 * calendar changed).
 */
export function diffCpmTasks(
  prev: readonly CpmTask[],
  next: readonly CpmTask[]
): { changed: string[]; structural: boolean } {
  if (prev.length !== next.length) return { changed: next.map((t) => t.id), structural: true };
  const changed: string[] = [];
  let structural = false;
  for (let i = 0; i < next.length; i++) {
    const a = prev[i]!;
    const b = next[i]!;
    if (a.id !== b.id) return { changed: next.map((t) => t.id), structural: true };
    if (a === b) continue;
    // A task finished or reopened, or moved to another summary, changes the network too (1.57).
    if (Boolean(a.done) !== Boolean(b.done) || (a.parent ?? null) !== (b.parent ?? null)) structural = true;
    if (!sameLinks(a, b) || !sameCalendar(a, b)) structural = true;
    if (!sameInputs(a, b) || !sameLinks(a, b)) changed.push(b.id);
  }
  return { changed, structural };
}

// --- incremental ----------------------------------------------------------------

/** A binary heap of node numbers ordered by a key array. */
function heap(key: Int32Array, max: boolean) {
  const items: number[] = [];
  const queued = new Uint8Array(key.length);
  const less = (a: number, b: number) => (max ? key[a]! > key[b]! : key[a]! < key[b]!);
  return {
    get size() {
      return items.length;
    },
    push(n: number) {
      if (queued[n]) return;
      queued[n] = 1;
      items.push(n);
      let i = items.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!less(items[i]!, items[p]!)) break;
        [items[i], items[p]] = [items[p]!, items[i]!];
        i = p;
      }
    },
    pop(): number {
      const top = items[0]!;
      const last = items.pop()!;
      if (items.length) {
        items[0] = last;
        let i = 0;
        for (;;) {
          const l = 2 * i + 1;
          const r = l + 1;
          let m = i;
          if (l < items.length && less(items[l]!, items[m]!)) m = l;
          if (r < items.length && less(items[r]!, items[m]!)) m = r;
          if (m === i) break;
          [items[i], items[m]] = [items[m]!, items[i]!];
          i = m;
        }
      }
      queued[top] = 0;
      return top;
    },
  };
}

/**
 * The CPM after some tasks changed. `next` is the whole new task list; what
 * changed is worked out by `diffCpmTasks`. Returns a new state (`prev` when
 * nothing changed); `prev` itself is never modified.
 * Results for tasks the change does not reach are the same objects as
 * before, so a client can skip re-rendering them.
 */
export function updateCpm(prev: CpmState, next: readonly CpmTask[], opts?: CpmOptions): CpmState {
  const old = prev.graph;
  // Repeated ids (never written by the app) take the full path.
  const duplicates = old.expanded.length !== old.ids.length;
  const expanded = expandElapsedCpm(expandSummaries(next).tasks);
  // Always worked out here (one cheap comparison per task and link), so a
  // caller can never leave a change out.
  const diff = diffCpmTasks(old.expanded, expanded);
  // Calendars count from the origin: a new origin needs new calendar axes.
  const origin = opts?.origin ? opts.origin.slice(0, 10) : null;
  const moved = origin !== old.origin && old.cal != null;
  if (diff.structural || duplicates || moved) {
    if (!diff.structural && !moved && !diff.changed.length) return prev;
    const st = cpmFull(next, opts);
    st.stats.mode = "rebuild";
    return st;
  }
  if (!diff.changed.length) return prev;

  // Same graph (no duplicates, same order: row i is node i), new inputs on some nodes.
  const g: CpmGraph = { ...old, task: [...expanded], expanded, source: next, dur: Float64Array.from(old.dur) };
  const isSeed = new Uint8Array(g.ids.length);
  const seeds: number[] = [];
  for (const id of diff.changed) {
    const n = g.node.get(id);
    if (n == null || isSeed[n]) continue;
    isSeed[n] = 1;
    g.dur[n] = durOf(g.task[n]!);
    seeds.push(n);
    // ALAP on or off changes which tasks the ALAP step looks at.
    const late = (t: CpmTask) => constraintOf(t).type === "ALAP" && t.pin == null;
    if (late(old.task[n]!) !== late(g.task[n]!)) {
      const st = cpmFull(next, opts);
      st.stats.mode = "rebuild";
      return st;
    }
  }

  const st: CpmState = {
    graph: g,
    es0: Float64Array.from(prev.es0),
    ef0: Float64Array.from(prev.ef0),
    ls: Float64Array.from(prev.ls),
    lf: Float64Array.from(prev.lf),
    es: new Float64Array(prev.es.length),
    ef: new Float64Array(prev.ef.length),
    hasEs: new Uint8Array(prev.hasEs.length),
    hasLs: Uint8Array.from(prev.hasLs),
    projectEnd: prev.projectEnd,
    projectEndFinal: prev.projectEndFinal,
    byNode: [...prev.byNode],
    results: [],
    stats: { mode: "incremental", forward: 0, backward: 0, results: 0 },
  };
  const dirty = new Set<number>(seeds);

  // Forward: from the changed tasks along their successors, in order, while
  // dates move. Tasks in or after a loop of links are never scheduled forward.
  const fq = heap(g.rank, false);
  for (const n of seeds) if (g.rank[n]! >= 0) fq.push(n);
  let efMoved = false;
  while (fq.size) {
    const n = fq.pop();
    const start = forwardAt(g, st, n);
    const finish = start + g.dur[n]!;
    st.stats.forward += 1;
    const startMoved = !Object.is(start, st.es0[n]);
    const finishMoved = !Object.is(finish, st.ef0[n]);
    if (!startMoved && !finishMoved) continue;
    if (finishMoved) efMoved = true;
    st.es0[n] = start;
    st.ef0[n] = finish;
    dirty.add(n);
    for (let k = g.succStart[n]!; k < g.succStart[n + 1]!; k++) {
      const s = g.succNode[k]!;
      if (g.rank[s]! >= 0) fq.push(s);
    }
  }
  if (efMoved) {
    const fwd = new Uint8Array(g.ids.length);
    for (const n of g.order) fwd[n] = 1;
    st.projectEnd = projectEnds(g, st.ef0, fwd);
  }

  // Backward: every late date hangs off the project finish, so when it moved
  // the whole backward pass runs; otherwise only the changed tasks and their
  // predecessors can move.
  if (!sameEnds(st.projectEnd, prev.projectEnd)) {
    fullBackward(g, st);
    for (const n of g.backOrder) dirty.add(n);
  } else {
    const bq = heap(g.backRank, false);
    for (const n of seeds) if (g.backRank[n]! >= 0) bq.push(n);
    while (bq.size) {
      const n = bq.pop();
      const finish = backwardAt(g, st, n);
      const start = finish - g.dur[n]!;
      st.stats.backward += 1;
      if (Object.is(finish, st.lf[n]) && Object.is(start, st.ls[n])) continue;
      st.lf[n] = finish;
      st.ls[n] = start;
      dirty.add(n);
      for (let k = g.predStart[n]!; k < g.predStart[n + 1]!; k++) {
        const p = g.predNode[k]!;
        if (g.backRank[p]! >= 0) bq.push(p);
      }
    }
  }

  applyAlap(g, st);
  for (const n of g.alap) dirty.add(n);
  st.projectEndFinal = projectEnds(g, st.ef, st.hasEs);
  settleHidden(g, st);
  for (const n of g.hidden) {
    if (!Object.is(st.es[n], prev.es[n]) || !Object.is(st.ef[n], prev.ef[n])) dirty.add(n);
  }

  // Results: all of them when the final finish moved (the last tasks' free
  // float hangs off it); otherwise the moved tasks and their predecessors,
  // whose free float reads their successors' dates.
  const recompute = (n: number) => {
    const r = resultAt(g, st, n);
    st.stats.results += 1;
    if (!sameResult(st.byNode[n], r)) st.byNode[n] = r;
  };
  if (!sameEnds(st.projectEndFinal, prev.projectEndFinal)) {
    for (let n = 0; n < g.ids.length; n++) recompute(n);
  } else {
    const touch = new Set<number>();
    for (const n of dirty) {
      touch.add(n);
      for (let k = g.predStart[n]!; k < g.predStart[n + 1]!; k++) touch.add(g.predNode[k]!);
    }
    for (const n of touch) recompute(n);
  }
  rollUp(g, st);
  st.results = rowsOf(g, st.byNode);
  return st;
}
