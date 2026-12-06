/**
 * Network diagram grouped by summary task (1.44), as Project's network
 * diagram collapses an outline: a collapsed summary is one box standing in
 * for everything under it, and links into or out of its tasks are drawn to
 * and from that box (one line per pair of boxes, however many links).
 *
 * - `level` 0 shows every task. `level` L collapses every summary at outline
 *   level L or deeper, unless the person opened it (`expanded`); opening one
 *   shows its children, with their own summaries still closed.
 * - `collapsed` closes a summary whatever the level.
 * - An open summary is not drawn (its tasks are), unless it has links of its
 *   own.
 */

export type OutlineTask = { id: string; parent_id: string | null };
export type NetworkLink = { from: string; to: string };

export type CollapseOptions = {
  /** 0 = every task; L = summaries at outline level L and deeper start closed. */
  level: number;
  expanded?: ReadonlySet<string>;
  collapsed?: ReadonlySet<string>;
};

export type CollapsedNetwork = {
  /** Boxes to draw, in outline order. */
  visible: string[];
  /** Each task → the box that shows it (itself or a closed summary); null when not drawn (an open summary with no links). */
  boxOf: Map<string, string | null>;
  /** Closed summaries → every task under them. */
  groups: Map<string, string[]>;
  /** Tasks with children. */
  summaries: Set<string>;
  /** Outline level of each task (1 = top). */
  depth: Map<string, number>;
  /** Deepest outline level that has a summary (0 = no summaries). */
  maxSummaryLevel: number;
};

/** Children lists and outline levels; a parent outside the list makes a root. */
function outline(tasks: readonly OutlineTask[]) {
  const ids = new Set(tasks.map((t) => t.id));
  const children = new Map<string, string[]>();
  const roots: string[] = [];
  for (const t of tasks) {
    const p = t.parent_id && t.parent_id !== t.id && ids.has(t.parent_id) ? t.parent_id : null;
    if (!p) {
      roots.push(t.id);
      continue;
    }
    const list = children.get(p) ?? [];
    list.push(t.id);
    children.set(p, list);
  }
  return { children, roots };
}

export function collapseNetwork(
  tasks: readonly OutlineTask[],
  links: readonly NetworkLink[],
  opts: CollapseOptions
): CollapsedNetwork {
  const { children, roots } = outline(tasks);
  const linked = new Set<string>();
  for (const l of links) {
    if (l.from === l.to) continue;
    linked.add(l.from);
    linked.add(l.to);
  }
  const visible: string[] = [];
  const boxOf = new Map<string, string | null>();
  const groups = new Map<string, string[]>();
  const summaries = new Set<string>(children.keys());
  const depth = new Map<string, number>();
  let maxSummaryLevel = 0;
  const closed = (id: string, d: number) =>
    Boolean(opts.collapsed?.has(id)) || (opts.level > 0 && d >= opts.level && !opts.expanded?.has(id));

  // Depth-first in outline order, carrying the closed summary above (if any).
  const stack: { id: string; d: number; box: string | null }[] = [];
  for (let i = roots.length - 1; i >= 0; i--) stack.push({ id: roots[i]!, d: 1, box: null });
  const seen = new Set<string>();
  while (stack.length) {
    const { id, d, box } = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    depth.set(id, d);
    const kids = children.get(id);
    if (kids) maxSummaryLevel = Math.max(maxSummaryLevel, d);
    let under = box;
    if (box) {
      boxOf.set(id, box);
      groups.get(box)!.push(id);
    } else if (kids && closed(id, d)) {
      visible.push(id);
      boxOf.set(id, id);
      groups.set(id, []);
      under = id;
    } else if (kids && !linked.has(id)) {
      boxOf.set(id, null);
    } else {
      visible.push(id);
      boxOf.set(id, id);
    }
    if (kids) for (let i = kids.length - 1; i >= 0; i--) stack.push({ id: kids[i]!, d: d + 1, box: under });
  }
  // A parent loop leaves tasks unreached: draw them as they are.
  for (const t of tasks) {
    if (seen.has(t.id)) continue;
    seen.add(t.id);
    depth.set(t.id, 1);
    visible.push(t.id);
    boxOf.set(t.id, t.id);
  }
  return { visible, boxOf, groups, summaries, depth, maxSummaryLevel };
}

export type BoxLink<L> = {
  from: string;
  to: string;
  /** The task links this line stands for. */
  links: L[];
};

/** Links between boxes: one per pair, none inside a box. */
export function linksBetweenBoxes<L extends NetworkLink>(
  links: readonly L[],
  boxOf: ReadonlyMap<string, string | null>
): BoxLink<L>[] {
  const out = new Map<string, BoxLink<L>>();
  for (const l of links) {
    const a = boxOf.get(l.from);
    const b = boxOf.get(l.to);
    if (!a || !b || a === b) continue;
    const key = `${a}\u0000${b}`;
    const hit = out.get(key);
    if (hit) hit.links.push(l);
    else out.set(key, { from: a, to: b, links: [l] });
  }
  return [...out.values()];
}

/**
 * The level to open at: every task when that is few enough boxes, else the
 * deepest outline level that keeps to `comfort` boxes (level 1 at least).
 */
export function defaultCollapseLevel(
  tasks: readonly OutlineTask[],
  links: readonly NetworkLink[],
  comfort: number
): number {
  const all = collapseNetwork(tasks, links, { level: 0 });
  if (all.visible.length <= comfort || all.maxSummaryLevel === 0) return 0;
  for (let level = all.maxSummaryLevel; level >= 1; level--) {
    if (collapseNetwork(tasks, links, { level }).visible.length <= comfort) return level;
  }
  return 1;
}
