/** Dense left→right layered layout for task dependency graphs (no dagre). */

export const DEP_GRAPH_NODE_W = 168;
export const DEP_GRAPH_NODE_H = 48;
export const DEP_GRAPH_H_GAP = 56;
export const DEP_GRAPH_V_GAP = 16;
export const DEP_GRAPH_PAD = 24;
/** Honest UX ceiling — beyond this we refuse to render the canvas. */
export const DEP_GRAPH_MAX_NODES = 500;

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

/** Longest-path layering; cycle members get a best-effort layer after a guard. */
export function assignLayers(
  nodeIds: string[],
  edges: DepGraphEdgeInput[]
): Map<string, number> {
  const ids = uniqueIds(nodeIds);
  const idSet = new Set(ids);
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const id of ids) {
    preds.set(id, []);
    succs.set(id, []);
  }
  for (const e of edges) {
    if (!idSet.has(e.from) || !idSet.has(e.to) || e.from === e.to) continue;
    preds.get(e.to)!.push(e.from);
    succs.get(e.from)!.push(e.to);
  }

  const layer = new Map<string, number>();
  const remaining = new Set(ids);
  let guard = 0;
  while (remaining.size && guard++ < ids.length * 3) {
    let progressed = false;
    for (const id of [...remaining]) {
      const ps = preds.get(id)!;
      if (ps.some((p) => remaining.has(p) && !layer.has(p))) continue;
      const known = ps.filter((p) => layer.has(p));
      const L = known.length ? Math.max(...known.map((p) => layer.get(p)!)) + 1 : 0;
      layer.set(id, L);
      remaining.delete(id);
      progressed = true;
    }
    if (!progressed) {
      // Cycle residue: pin remaining at current max + 1 in stable id order.
      const maxL = Math.max(0, ...[...layer.values()]);
      const stuck = [...remaining].sort();
      for (const id of stuck) {
        layer.set(id, maxL + 1);
        remaining.delete(id);
      }
    }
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
  for (const list of byLayer.values()) list.sort();

  const layerKeys = [...byLayer.keys()].sort((a, b) => a - b);
  const orderIndex = new Map<string, number>();
  function reindex() {
    orderIndex.clear();
    for (const L of layerKeys) {
      (byLayer.get(L) ?? []).forEach((id, i) => orderIndex.set(id, i));
    }
  }
  reindex();

  for (let pass = 0; pass < 4; pass++) {
    // Forward: order by predecessor barycenters.
    for (const L of layerKeys) {
      const list = byLayer.get(L)!;
      list.sort((a, b) => {
        const ba = barycenter(a, preds.get(a)!, orderIndex);
        const bb = barycenter(b, preds.get(b)!, orderIndex);
        return ba - bb || a.localeCompare(b);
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
        return ba - bb || a.localeCompare(b);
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
