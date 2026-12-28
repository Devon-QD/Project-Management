/**
 * Gantt links (1.10.0): connector geometry and link chains.
 *
 * Pure, so the Gantt, the print view and the tests share one drawing.
 * Units are whatever the caller draws in: px on screen, mm on paper.
 *
 * A link joins the predecessor's bar end to the successor's bar end that
 * its type names (MS Project PredecessorLink): FS = finish → start,
 * SS = start → start, FF = finish → finish, SF = start → finish. Lag and
 * lead move the successor's dates, not the anchors, so a lead (negative
 * lag) is simply a link that points back in time and takes a detour.
 */
import { formatLag } from "@/lib/schedule/part-day";
import type { DependencyType } from "@/modules/tasks/store";

export type LinkEnd = "start" | "finish";

/** Which bar end the link leaves (predecessor) and reaches (successor). */
export function linkEnds(type: DependencyType): { from: LinkEnd; to: LinkEnd } {
  return {
    from: type === "SS" || type === "SF" ? "start" : "finish",
    to: type === "FS" || type === "SS" ? "start" : "finish",
  };
}

/** `FS`, `SS +2d`, `FS -1d`: the relationship as people say it. */
export function linkLabel(
  type: DependencyType,
  lag: number,
  hours?: number | null,
  elapsed?: { unit: "ed" | "eh"; hours: number } | null
): string {
  // Elapsed lags (1.36) keep their unit: "FS +3ed".
  if (elapsed) return `${type} ${formatLag({ lag_unit: elapsed.unit, lag_hours: elapsed.hours }).replace("−", "-")}`.trim();
  // Lags given in hours (1.25) show as hours: "FS +4h".
  if (hours != null) return hours ? `${type} ${hours > 0 ? "+" : "-"}${+Math.abs(hours).toFixed(2)}h` : type;
  if (!lag) return type;
  return `${type} ${lag > 0 ? "+" : "-"}${Math.abs(lag)}d`;
}

/** A bar's drawn box: left and right edges, and its vertical centre. */
export type BarBox = { left: number; right: number; y: number };

export type LinkGeometryOptions = {
  /** Row pitch; a detour runs along the row boundary next to the successor. */
  rowHeight: number;
  /** Straight run out of and into a bar before the first / after the last bend. */
  gap?: number;
  /** Elbow corner radius. */
  radius?: number;
  /** Arrowhead length and half width. */
  arrowLength?: number;
  arrowHalfWidth?: number;
  /** Decimal places in the path strings. */
  precision?: number;
};

export type Point = [number, number];

export type LinkGeometry = {
  /** Rounded orthogonal line, ending inside the arrowhead. */
  d: string;
  /** Small tapered arrowhead; its tip touches the successor's bar end. */
  arrow: string;
  /** The square-cornered route before rounding (first point = predecessor end). */
  points: Point[];
  /** "direct" = one vertical run; "detour" = back-in-time or too tight, so it loops. */
  route: "direct" | "detour";
  /** Direction of travel into the successor: 1 = rightwards, -1 = leftwards. */
  entry: 1 | -1;
  /** Label anchor beside the last vertical run, in the successor's row. */
  labelX: number;
  labelY: number;
  labelAnchor: "start" | "end";
  /** Vertical extent of the route. */
  top: number;
  bottom: number;
};

const DEFAULTS = {
  gap: 10,
  radius: 6,
  arrowLength: 6,
  arrowHalfWidth: 3.2,
  precision: 2,
};

function fmt(n: number, precision: number) {
  const f = 10 ** precision;
  const v = Math.round(n * f) / f;
  return Object.is(v, -0) ? "0" : String(v);
}

/** Drop repeated points and points in the middle of a straight run. */
function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    out.push(p);
  }
  for (let i = out.length - 2; i >= 1; i--) {
    const [a, b, c] = [out[i - 1]!, out[i]!, out[i + 1]!];
    const sameX = a[0] === b[0] && b[0] === c[0];
    const sameY = a[1] === b[1] && b[1] === c[1];
    if (sameX || sameY) out.splice(i, 1);
  }
  return out;
}

function segLen(a: Point, b: Point) {
  return Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
}

function unit(a: Point, b: Point): Point {
  const len = segLen(a, b) || 1;
  return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
}

/**
 * Orthogonal route from the predecessor's end to the successor's end.
 * Direct when one vertical run fits between the two stubs; otherwise a
 * detour along the row boundary next to the successor.
 */
export function linkRoute(
  type: DependencyType,
  pred: BarBox,
  succ: BarBox,
  rowHeight: number,
  gap = DEFAULTS.gap
): { points: Point[]; route: "direct" | "detour"; entry: 1 | -1 } {
  const ends = linkEnds(type);
  const x1 = ends.from === "finish" ? pred.right : pred.left;
  const x2 = ends.to === "start" ? succ.left : succ.right;
  const exit: 1 | -1 = ends.from === "finish" ? 1 : -1;
  const entry: 1 | -1 = ends.to === "start" ? 1 : -1;
  const y1 = pred.y;
  const y2 = succ.y;

  // A vertical at v works when it is at least `gap` past the exit and
  // `gap` before the entry, each in its own direction of travel.
  const lower = Math.max(
    exit === 1 ? x1 + gap : -Infinity,
    entry === -1 ? x2 + gap : -Infinity
  );
  const upper = Math.min(
    exit === -1 ? x1 - gap : Infinity,
    entry === 1 ? x2 - gap : Infinity
  );
  if (y1 !== y2 && lower <= upper) {
    // Bend as close to the predecessor as allowed (MS Project style).
    const v = exit === 1 ? lower : upper;
    return {
      points: simplify([
        [x1, y1],
        [v, y1],
        [v, y2],
        [x2, y2],
      ]),
      route: "direct",
      entry,
    };
  }
  const a = x1 + exit * gap;
  const b = x2 - entry * gap;
  const dir = y2 >= y1 ? 1 : -1;
  const midY = y2 - (dir * rowHeight) / 2;
  return {
    points: simplify([
      [x1, y1],
      [a, y1],
      [a, midY],
      [b, midY],
      [b, y2],
      [x2, y2],
    ]),
    route: "detour",
    entry,
  };
}

/**
 * Rounded path through orthogonal points. Each bend gets `radius`, cut
 * down so neighbouring bends never overlap; the last run keeps room for
 * the arrowhead. The line stops `trim` short of the last point.
 */
export function roundedPath(
  points: Point[],
  radius: number,
  trim = 0,
  reserveEnd = 0,
  precision = DEFAULTS.precision
): string {
  if (points.length < 2) return "";
  const n = points.length;
  const f = (v: number) => fmt(v, precision);
  const parts = [`M${f(points[0]![0])},${f(points[0]![1])}`];
  for (let i = 1; i < n - 1; i++) {
    const prev = points[i - 1]!;
    const p = points[i]!;
    const next = points[i + 1]!;
    const lenIn = segLen(prev, p);
    const lenOut = segLen(p, next);
    // First and last runs belong to one bend; middle runs are shared.
    const capIn = i === 1 ? lenIn : lenIn / 2;
    const capOut = i + 1 === n - 1 ? Math.max(0, lenOut - reserveEnd) : lenOut / 2;
    const r = Math.max(0, Math.min(radius, capIn, capOut));
    const [ix, iy] = unit(prev, p);
    const [ox, oy] = unit(p, next);
    const ax = p[0] - ix * r;
    const ay = p[1] - iy * r;
    const bx = p[0] + ox * r;
    const by = p[1] + oy * r;
    parts.push(`L${f(ax)},${f(ay)}`);
    if (r > 0) parts.push(`Q${f(p[0])},${f(p[1])} ${f(bx)},${f(by)}`);
  }
  const last = points[n - 1]!;
  const [lx, ly] = unit(points[n - 2]!, last);
  parts.push(`L${f(last[0] - lx * trim)},${f(last[1] - ly * trim)}`);
  return parts.join(" ");
}

/** Tapered arrowhead (swept back edge) pointing along `dir` with its tip at (x, y). */
export function arrowHead(
  x: number,
  y: number,
  dir: 1 | -1,
  length = DEFAULTS.arrowLength,
  halfWidth = DEFAULTS.arrowHalfWidth,
  precision = DEFAULTS.precision
): string {
  const f = (v: number) => fmt(v, precision);
  const bx = x - dir * length;
  const notch = x - dir * length * 0.6;
  return `M${f(x)},${f(y)} L${f(bx)},${f(y - halfWidth)} Q${f(notch)},${f(y)} ${f(bx)},${f(y + halfWidth)} Z`;
}

/** Everything needed to draw one link between two bars. */
export function linkGeometry(
  type: DependencyType,
  pred: BarBox,
  succ: BarBox,
  opts: LinkGeometryOptions
): LinkGeometry {
  const gap = opts.gap ?? DEFAULTS.gap;
  const radius = opts.radius ?? DEFAULTS.radius;
  const arrowLength = opts.arrowLength ?? DEFAULTS.arrowLength;
  const arrowHalfWidth = opts.arrowHalfWidth ?? DEFAULTS.arrowHalfWidth;
  const precision = opts.precision ?? DEFAULTS.precision;
  const { points, route, entry } = linkRoute(type, pred, succ, opts.rowHeight, gap);
  const tip = points[points.length - 1]!;
  const d = roundedPath(points, radius, arrowLength * 0.6, arrowLength, precision);
  const arrow = arrowHead(tip[0], tip[1], entry, arrowLength, arrowHalfWidth, precision);
  // Last vertical run: the point before the final horizontal run.
  const bend = points[points.length - 2] ?? points[0]!;
  const ys = points.map((p) => p[1]);
  return {
    d,
    arrow,
    points,
    route,
    entry,
    labelX: bend[0] + entry * 3,
    labelY: tip[1] - opts.rowHeight * 0.32,
    labelAnchor: entry === 1 ? "start" : "end",
    top: Math.min(...ys),
    bottom: Math.max(...ys),
  };
}

// ---------------------------------------------------------------------------
// Chains: everything upstream and downstream of a task or a link.

export type LinkEdge = { key: string; pred: string; succ: string };

export type LinkGraph = {
  /** Links leaving a task (to its successors). */
  out: Map<string, LinkEdge[]>;
  /** Links reaching a task (from its predecessors). */
  in: Map<string, LinkEdge[]>;
};

export function buildLinkGraph(edges: Iterable<LinkEdge>): LinkGraph {
  const out = new Map<string, LinkEdge[]>();
  const inn = new Map<string, LinkEdge[]>();
  for (const e of edges) {
    const o = out.get(e.pred);
    if (o) o.push(e);
    else out.set(e.pred, [e]);
    const i = inn.get(e.succ);
    if (i) i.push(e);
    else inn.set(e.succ, [e]);
  }
  return { out, in: inn };
}

export type LinkChain = {
  /** Tasks on the chain, the focus included. */
  tasks: Set<string>;
  /** Link keys on the chain. */
  links: Set<string>;
  /** True when the cap stopped the walk before the chain ended. */
  truncated: boolean;
};

/** Enough to trace any real programme; stops a 10,000-link web freezing hover. */
export const CHAIN_LINK_CAP = 600;

export type ChainFocus = { task: string } | { link: LinkEdge };

/**
 * Transitive chain through a task (its predecessors' predecessors and its
 * successors' successors) or through a link (upstream of its predecessor,
 * downstream of its successor). Not side branches: a sibling that only
 * shares a predecessor is not on the chain. Breadth-first in both
 * directions at once, so the cap keeps the nearest links. Cycles are safe.
 */
export function linkChain(
  graph: LinkGraph,
  focus: ChainFocus,
  cap = CHAIN_LINK_CAP,
  /** Upstream only (predecessors' predecessors), downstream only, or both (1.25). */
  direction: "both" | "up" | "down" = "both"
): LinkChain {
  const tasks = new Set<string>();
  const links = new Set<string>();
  const seenUp = new Set<string>();
  const seenDown = new Set<string>();
  const up: string[] = [];
  const down: string[] = [];
  const goUp = direction !== "down";
  const goDown = direction !== "up";
  if ("task" in focus) {
    tasks.add(focus.task);
    seenUp.add(focus.task);
    seenDown.add(focus.task);
    if (goUp) up.push(focus.task);
    if (goDown) down.push(focus.task);
  } else {
    const l = focus.link;
    links.add(l.key);
    tasks.add(l.pred);
    tasks.add(l.succ);
    seenUp.add(l.pred);
    seenDown.add(l.succ);
    if (goUp) up.push(l.pred);
    if (goDown) down.push(l.succ);
  }
  let ui = 0;
  let di = 0;
  let truncated = false;
  const full = () => links.size >= cap;
  while ((ui < up.length || di < down.length) && !truncated) {
    if (ui < up.length) {
      const id = up[ui++]!;
      for (const e of graph.in.get(id) ?? []) {
        if (links.has(e.key)) continue;
        if (full()) {
          truncated = true;
          break;
        }
        links.add(e.key);
        tasks.add(e.pred);
        if (!seenUp.has(e.pred)) {
          seenUp.add(e.pred);
          up.push(e.pred);
        }
      }
    }
    if (truncated) break;
    if (di < down.length) {
      const id = down[di++]!;
      for (const e of graph.out.get(id) ?? []) {
        if (links.has(e.key)) continue;
        if (full()) {
          truncated = true;
          break;
        }
        links.add(e.key);
        tasks.add(e.succ);
        if (!seenDown.has(e.succ)) {
          seenDown.add(e.succ);
          down.push(e.succ);
        }
      }
    }
  }
  return { tasks, links, truncated };
}

/**
 * Links worth drawing for the rows on screen: any link whose vertical run
 * crosses rows [first, last] (inclusive), not only links that start or end
 * there, so a long link through the viewport still shows.
 */
export function linksInRows<T extends { fromRow: number; toRow: number }>(
  links: readonly T[],
  first: number,
  last: number
): T[] {
  if (last < first) return [];
  return links.filter((l) => {
    const lo = Math.min(l.fromRow, l.toRow);
    const hi = Math.max(l.fromRow, l.toRow);
    return hi >= first && lo <= last;
  });
}
