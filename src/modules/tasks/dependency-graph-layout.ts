/**
 * Dense left→right layered layout for task dependency graphs (no dagre).
 *
 * Network diagram for whole programmes (1.44): boxes carry dates, duration
 * and float, so they are bigger; layering is linear (Kahn), and the view
 * draws only the boxes and links in sight (`inView`), so thousands of boxes
 * stay smooth. Summary tasks can stand in for everything under them
 * (network-collapse.ts).
 */

export const DEP_GRAPH_NODE_W = 200;
export const DEP_GRAPH_NODE_H = 76;
export const DEP_GRAPH_H_GAP = 56;
export const DEP_GRAPH_V_GAP = 18;
export const DEP_GRAPH_PAD = 24;
/**
 * Most boxes drawn one by one. Larger schedules start grouped by summary
 * task; a flat schedule past this is refused (Table and Gantt show it all).
 */
export const DEP_GRAPH_MAX_NODES = 5000;
/** Above this many boxes the diagram opens grouped by summary task. */
export const DEP_GRAPH_COMFORT_NODES = 300;

export type DepGraphEdgeInput = {
  /** Predecessor task id. */
  from: string;
  /** Successor task id. */
  to: string;
};

export type DepGraphLayoutNode = {
  id: string;
  x: number;
  y: number;
  layer: number;
  index: number;
};

export type DepGraphLayout = {
  nodes: DepGraphLayoutNode[];
  width: number;
  height: number;
};

function uniqueIds(ids: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Longest-path layering in linear time (Kahn). Tasks in a loop (and those
 * after them) go one layer past everything else, in id order.
 */
export function assignLayers(
  nodeIds: string[],
  edges: DepGraphEdgeInput[]
): Map<string, number> {
  const ids = uniqueIds(nodeIds);
  const idSet = new Set(ids);
  const succs = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const id of ids) {
    succs.set(id, []);
    indegree.set(id, 0);
  }
  const seen = new Set<string>();
  for (const e of edges) {
    if (!idSet.has(e.from) || !idSet.has(e.to) || e.from === e.to) continue;
    const key = `${e.from}\u0000${e.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    succs.get(e.from)!.push(e.to);
    indegree.set(e.to, indegree.get(e.to)! + 1);
  }

  const layer = new Map<string, number>();
  const queue: string[] = [];
  for (const id of ids) if (indegree.get(id) === 0) queue.push(id);
  const level = new Map<string, number>();
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]!;
    const L = level.get(id) ?? 0;
    layer.set(id, L);
    for (const s of succs.get(id)!) {
      if (L + 1 > (level.get(s) ?? 0)) level.set(s, L + 1);
      const left = indegree.get(s)! - 1;
      indegree.set(s, left);
      if (left === 0) queue.push(s);
    }
  }
  if (layer.size < ids.length) {
    // Cycle residue: pin remaining at current max + 1 in stable id order.
    const maxL = Math.max(0, ...layer.values());
    for (const id of ids.filter((x) => !layer.has(x)).sort()) layer.set(id, maxL + 1);
  }
  return layer;
}

function barycenter(
  id: string,
  neighbors: string[],
  orderIndex: Map<string, number>
) {
  if (!neighbors.length) return orderIndex.get(id) ?? 0;
  let sum = 0;
  let n = 0;
  for (const nb of neighbors) {
    const i = orderIndex.get(nb);
    if (i == null) continue;
    sum += i;
    n++;
  }
  return n ? sum / n : (orderIndex.get(id) ?? 0);
}

/**
 * Sugiyama-lite: layers by longest path, then barycenter sweeps to cut crossings.
 */
export function layoutDependencyGraph(
  nodeIds: string[],
  edges: DepGraphEdgeInput[]
): DepGraphLayout {
  const ids = uniqueIds(nodeIds);
  if (!ids.length) return { nodes: [], width: DEP_GRAPH_PAD * 2, height: DEP_GRAPH_PAD * 2 };

  const idSet = new Set(ids);
  const cleanEdges = edges.filter(
    (e) => idSet.has(e.from) && idSet.has(e.to) && e.from !== e.to
  );
  const layers = assignLayers(ids, cleanEdges);

  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const id of ids) {
    preds.set(id, []);
    succs.set(id, []);
  }
  for (const e of cleanEdges) {
    preds.get(e.to)!.push(e.from);
    succs.get(e.from)!.push(e.to);
  }

  const byLayer = new Map<number, string[]>();
  for (const id of ids) {
    const L = layers.get(id) ?? 0;
    const list = byLayer.get(L) ?? [];
    list.push(id);
    byLayer.set(L, list);
  }
  // Input order (the outline) first, so unlinked tasks read top to bottom.
  const order = new Map(ids.map((id, i) => [id, i]));
  const byOrder = (a: string, b: string) => order.get(a)! - order.get(b)!;
  for (const list of byLayer.values()) list.sort(byOrder);

  const layerKeys = [...byLayer.keys()].sort((a, b) => a - b);
  const orderIndex = new Map<string, number>();
  function reindex() {
    orderIndex.clear();
    for (const L of layerKeys) {
      (byLayer.get(L) ?? []).forEach((id, i) => orderIndex.set(id, i));
    }
  }
  reindex();

  // Fewer sweeps on very large graphs: each one sorts every layer.
  const passes = ids.length > 2000 ? 2 : 4;
  for (let pass = 0; pass < passes; pass++) {
    // Forward: order by predecessor barycenters.
    for (const L of layerKeys) {
      const list = byLayer.get(L)!;
      list.sort((a, b) => {
        const ba = barycenter(a, preds.get(a)!, orderIndex);
        const bb = barycenter(b, preds.get(b)!, orderIndex);
        return ba - bb || byOrder(a, b);
      });
    }
    reindex();
    // Backward: order by successor barycenters.
    for (let i = layerKeys.length - 1; i >= 0; i--) {
      const L = layerKeys[i]!;
      const list = byLayer.get(L)!;
      list.sort((a, b) => {
        const ba = barycenter(a, succs.get(a)!, orderIndex);
        const bb = barycenter(b, succs.get(b)!, orderIndex);
        return ba - bb || byOrder(a, b);
      });
    }
    reindex();
  }

  const maxCount = Math.max(1, ...[...byLayer.values()].map((l) => l.length));
  const nodes: DepGraphLayoutNode[] = [];
  for (const L of layerKeys) {
    const list = byLayer.get(L)!;
    const colH =
      list.length * DEP_GRAPH_NODE_H + Math.max(0, list.length - 1) * DEP_GRAPH_V_GAP;
    const totalH =
      maxCount * DEP_GRAPH_NODE_H + Math.max(0, maxCount - 1) * DEP_GRAPH_V_GAP;
    const y0 = DEP_GRAPH_PAD + (totalH - colH) / 2;
    list.forEach((id, index) => {
      nodes.push({
        id,
        layer: L,
        index,
        x: DEP_GRAPH_PAD + L * (DEP_GRAPH_NODE_W + DEP_GRAPH_H_GAP),
        y: y0 + index * (DEP_GRAPH_NODE_H + DEP_GRAPH_V_GAP),
      });
    });
  }

  const maxL = layerKeys.length ? layerKeys[layerKeys.length - 1]! : 0;
  const width =
    DEP_GRAPH_PAD * 2 +
    (maxL + 1) * DEP_GRAPH_NODE_W +
    maxL * DEP_GRAPH_H_GAP;
  const height =
    DEP_GRAPH_PAD * 2 +
    maxCount * DEP_GRAPH_NODE_H +
    Math.max(0, maxCount - 1) * DEP_GRAPH_V_GAP;

  return { nodes, width, height };
}

/** Cubic path from predecessor right edge to successor left edge. */
export function edgePath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  nodeW = DEP_GRAPH_NODE_W,
  nodeH = DEP_GRAPH_NODE_H
) {
  const x1 = from.x + nodeW;
  const y1 = from.y + nodeH / 2;
  const x2 = to.x;
  const y2 = to.y + nodeH / 2;
  const dx = Math.max(24, (x2 - x1) * 0.45);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
}

export type ViewRect = { x: number; y: number; w: number; h: number };

/** Does a box at (x, y) touch the view, widened by `margin` on every side? */
export function boxInView(
  n: { x: number; y: number },
  view: ViewRect,
  margin = 0,
  nodeW = DEP_GRAPH_NODE_W,
  nodeH = DEP_GRAPH_NODE_H
): boolean {
  return (
    n.x + nodeW >= view.x - margin &&
    n.x <= view.x + view.w + margin &&
    n.y + nodeH >= view.y - margin &&
    n.y <= view.y + view.h + margin
  );
}

/** Does a link between two boxes cross the view? (Its bounding box does.) */
export function linkInView(
  a: { x: number; y: number },
  b: { x: number; y: number },
  view: ViewRect,
  margin = 0,
  nodeW = DEP_GRAPH_NODE_W,
  nodeH = DEP_GRAPH_NODE_H
): boolean {
  const x0 = Math.min(a.x + nodeW, b.x);
  const x1 = Math.max(a.x + nodeW, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y) + nodeH;
  return x1 >= view.x - margin && x0 <= view.x + view.w + margin && y1 >= view.y - margin && y0 <= view.y + view.h + margin;
}
