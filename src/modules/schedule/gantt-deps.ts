/**
 * Dependency intelligence (1.25.0): which links the Gantt draws, which it
 * lights, and what their tooltips say.
 *
 * Pure. Works on the same link edges and graph as gantt-links.ts, so the
 * modes never change a link, only whether it is drawn. Modes:
 * - all: every link, faint at rest; the hovered / selected chain lit;
 * - critical: links with both ends on the critical path (plus the lit chain);
 * - neighbours: the selected (or hovered) task's own predecessors and successors;
 * - selected: the whole chain upstream and downstream of the selected (or
 *   hovered) task, as far as it goes (the 1.10 "Selected only" mode);
 * - cross: links between two work packages (plus the lit chain).
 */
import {
  CHAIN_LINK_CAP,
  linkChain,
  linkEnds,
  type BarBox,
  type LinkChain,
  type LinkEdge,
  type LinkGraph,
  type Point,
} from "@/modules/schedule/gantt-links";
import {
  GANTT_LINK_MODES,
  GANTT_TRACE_DIRECTIONS,
  type GanttLinkMode,
  type GanttTraceDirection,
} from "@/modules/schedule/view-settings";
import type { DependencyType } from "@/modules/tasks/store";

/** The link modes, in menu order (stored as a view's `links`). */
export const GANTT_LINK_VIEW_MODES = GANTT_LINK_MODES;
export type GanttLinkViewMode = GanttLinkMode;

export const LINK_MODE_LABEL: Record<GanttLinkViewMode, string> = {
  all: "All links",
  critical: "Critical links only",
  neighbours: "Selected task: predecessors and successors",
  selected: "Selected task: full chain",
  cross: "Between work packages",
};

/** Modes that draw nothing until a task is selected or hovered. */
export function modeNeedsFocus(mode: GanttLinkViewMode) {
  return mode === "neighbours" || mode === "selected";
}

export const TRACE_DIRECTIONS = GANTT_TRACE_DIRECTIONS;
export type TraceDirection = GanttTraceDirection;

export const TRACE_LABEL: Record<TraceDirection, string> = {
  both: "Upstream and downstream",
  up: "Upstream (what drives it)",
  down: "Downstream (what it drives)",
};

/** A link the Gantt knows about: who it joins, how, and whether it crosses projects. */
/** An elapsed lag: round-the-clock hours, shown in days when given in days. */
export type ElapsedLag = { unit: "ed" | "eh"; hours: number };

/** A dependency's elapsed lag, or null. */
export function linkElapsed(d: { lag_unit?: string | null; lag_hours?: number | null }): ElapsedLag | null {
  if ((d.lag_unit !== "ed" && d.lag_unit !== "eh") || d.lag_hours == null || !Number.isFinite(d.lag_hours)) return null;
  return { unit: d.lag_unit, hours: d.lag_hours };
}

/** "3 elapsed days", "12 elapsed hours" (no sign). */
function elapsedWords(e: ElapsedLag): string {
  const days = Math.abs(e.hours) / 24;
  const whole = e.unit === "ed" && Math.abs(days - Math.round(days)) < 1e-9;
  const n = whole ? Math.round(days) : +Math.abs(e.hours).toFixed(2);
  return `${n} elapsed ${whole ? "day" : "hour"}${n === 1 ? "" : "s"}`;
}

export type GanttLinkEdge = LinkEdge & {
  type: DependencyType;
  lag: number;
  /** Lag given in hours (part-day scheduling, 1.25); null = in days. */
  lagHours?: number | null;
  /** Elapsed lag (1.36) in hours, and whether it was given in days; null = none. */
  elapsed?: ElapsedLag | null;
  /** Cross-project (master interface) link. */
  iface: boolean;
};

// ---------------------------------------------------------------------------
// Work packages

/** Outline levels a work package can be taken at (1 = top-level summaries). */
export const WORK_PACKAGE_LEVELS = [1, 2, 3] as const;

/**
 * Task → its work package: its ancestor at outline `level` (1 = the
 * top-level summary). A task above that level is its own package. Memoised
 * per resolver; safe on a broken (cyclic) parent chain.
 */
export function workPackageResolver(
  parentOf: (id: string) => string | null | undefined,
  level: number
): (id: string) => string {
  const memo = new Map<string, string>();
  const want = Math.max(1, Math.floor(level));
  return (id: string) => {
    const hit = memo.get(id);
    if (hit !== undefined) return hit;
    const chain: string[] = [];
    const seen = new Set<string>();
    let cur: string | null | undefined = id;
    while (cur && !seen.has(cur) && chain.length < 64) {
      seen.add(cur);
      chain.push(cur);
      cur = parentOf(cur);
    }
    // chain = [task, parent, ..., root]; level 1 is the root.
    const pkg = chain[Math.max(0, chain.length - want)] ?? id;
    memo.set(id, pkg);
    return pkg;
  };
}

/** A link between two different work packages (an interface link always is). */
export function isCrossPackage(
  e: Pick<GanttLinkEdge, "pred" | "succ" | "iface">,
  packageOf: (id: string) => string
) {
  return e.iface || packageOf(e.pred) !== packageOf(e.succ);
}

// ---------------------------------------------------------------------------
// Chains and pools

/** The task's own predecessors and successors (one link each way). */
export function neighbourChain(graph: LinkGraph, taskId: string, direction: TraceDirection = "both"): LinkChain {
  const tasks = new Set<string>([taskId]);
  const links = new Set<string>();
  if (direction !== "down") {
    for (const e of graph.in.get(taskId) ?? []) {
      links.add(e.key);
      tasks.add(e.pred);
    }
  }
  if (direction !== "up") {
    for (const e of graph.out.get(taskId) ?? []) {
      links.add(e.key);
      tasks.add(e.succ);
    }
  }
  return { tasks, links, truncated: false };
}

/**
 * The lit chain for a mode: a hovered link's chain, else the focus task's
 * (direct links in neighbours mode; the whole chain otherwise, capped).
 */
export function litChain(input: {
  graph: LinkGraph;
  mode: GanttLinkViewMode;
  direction: TraceDirection;
  focusTask: string | null;
  focusLink?: LinkEdge | null;
  cap?: number;
}): LinkChain | null {
  const cap = input.cap ?? CHAIN_LINK_CAP;
  if (input.focusLink) return linkChain(input.graph, { link: input.focusLink }, cap, input.direction);
  if (!input.focusTask) return null;
  if (input.mode === "neighbours") return neighbourChain(input.graph, input.focusTask, input.direction);
  return linkChain(input.graph, { task: input.focusTask }, cap, input.direction);
}

/**
 * Does a mode draw this link? `chain` is the lit chain (always drawn).
 * Neighbours / selected draw only the chain.
 */
export function linkInMode(
  mode: GanttLinkViewMode,
  e: { key: string; critical: boolean; cross: boolean },
  chain: ReadonlySet<string> | null
): boolean {
  if (chain?.has(e.key)) return true;
  switch (mode) {
    case "all":
      return true;
    case "critical":
      return e.critical;
    case "cross":
      return e.cross;
    default:
      return false;
  }
}

// ---------------------------------------------------------------------------
// Viewport culling and hit testing

/**
 * Horizontal extent of a link's route (timeline px) without building it:
 * the route never leaves [min end − gap, max end + gap], and its label sits
 * within `labelPad` of the successor end.
 */
export function linkXExtent(
  type: DependencyType,
  pred: BarBox,
  succ: BarBox,
  gap = 10,
  labelPad = 48
): { xMin: number; xMax: number } {
  const ends = linkEnds(type);
  const x1 = ends.from === "finish" ? pred.right : pred.left;
  const x2 = ends.to === "start" ? succ.left : succ.right;
  return {
    xMin: Math.min(x1, x2) - gap - labelPad,
    xMax: Math.max(x1, x2) + gap + labelPad,
  };
}

/** Distance from (x, y) to an orthogonal route. */
export function distanceToRoute(points: readonly Point[], x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!;
    const [bx, by] = points[i]!;
    const cx = Math.max(Math.min(ax, bx), Math.min(Math.max(ax, bx), x));
    const cy = Math.max(Math.min(ay, by), Math.min(Math.max(ay, by), y));
    const d = Math.hypot(x - cx, y - cy);
    if (d < best) best = d;
  }
  return best;
}

/** The link nearest (x, y) within `tolerance` px, preferring lit links on a tie. */
export function hitTestLinks<T extends { key: string; points: readonly Point[] }>(
  links: readonly T[],
  x: number,
  y: number,
  tolerance = 5,
  lit?: ReadonlySet<string> | null
): T | null {
  let best: T | null = null;
  let bestD = tolerance;
  for (const l of links) {
    const d = distanceToRoute(l.points, x, y) - (lit?.has(l.key) ? 0.5 : 0);
    if (d <= bestD) {
      bestD = d;
      best = l;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Tooltip words

export const LINK_TYPE_NAME: Record<DependencyType, string> = {
  FS: "Finish-to-start",
  SS: "Start-to-start",
  FF: "Finish-to-finish",
  SF: "Start-to-finish",
};

/** "2d lag", "1d lead", or null for none. */
export function lagWords(lag: number, lagHours?: number | null, elapsed?: ElapsedLag | null): string | null {
  if (elapsed) return elapsed.hours ? `${elapsedWords(elapsed)} ${elapsed.hours > 0 ? "lag" : "lead"}` : null;
  if (lagHours != null) {
    if (!lagHours) return null;
    return `${+Math.abs(lagHours).toFixed(2)}h ${lagHours > 0 ? "lag" : "lead"}`;
  }
  if (!lag) return null;
  const n = Math.abs(lag);
  return `${n}d ${lag > 0 ? "lag" : "lead"}`;
}

/**
 * What the successor waits for, in words: "Starts after “Excavate”
 * finishes, plus 2 days" (FS), "Finishes when “Pour” finishes" (FF).
 */
export function relationshipSentence(
  type: DependencyType,
  lag: number,
  predName: string,
  lagHours?: number | null,
  elapsed?: ElapsedLag | null
): string {
  const ends = linkEnds(type);
  const succVerb = ends.to === "start" ? "Starts" : "Finishes";
  const predVerb = ends.from === "start" ? "starts" : "finishes";
  const when = type === "FS" ? "after" : "when";
  const base = `${succVerb} ${when} “${predName}” ${predVerb}`;
  if (elapsed) return elapsed.hours ? `${base}, ${elapsed.hours > 0 ? "plus" : "less"} ${elapsedWords(elapsed)}` : base;
  if (lagHours != null) {
    if (!lagHours) return base;
    const h = +Math.abs(lagHours).toFixed(2);
    return `${base}, ${lagHours > 0 ? "plus" : "less"} ${h} hour${h === 1 ? "" : "s"}`;
  }
  if (!lag) return base;
  const n = Math.abs(lag);
  return `${base}, ${lag > 0 ? "plus" : "less"} ${n} day${n === 1 ? "" : "s"}`;
}
