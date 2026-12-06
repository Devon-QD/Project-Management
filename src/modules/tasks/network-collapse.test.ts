import { describe, expect, it } from "vitest";

import { assignLayers, boxInView, layoutDependencyGraph, linkInView } from "@/modules/tasks/dependency-graph-layout";
import { collapseNetwork, defaultCollapseLevel, linksBetweenBoxes } from "@/modules/tasks/network-collapse";

// Programme
// ├─ P1 Design (a1 → a2)
// ├─ P2 Build  (b1 → b2, and C under it: c1 → c2)
// └─ loose
const T = (id: string, parent_id: string | null = null) => ({ id, parent_id });
const tasks = [
  T("P1"),
  T("a1", "P1"),
  T("a2", "P1"),
  T("P2"),
  T("b1", "P2"),
  T("C", "P2"),
  T("c1", "C"),
  T("c2", "C"),
  T("b2", "P2"),
  T("loose"),
];
const links = [
  { from: "a1", to: "a2" },
  { from: "a2", to: "b1" },
  { from: "a2", to: "c1" },
  { from: "b1", to: "c1" },
  { from: "c1", to: "c2" },
  { from: "c2", to: "b2" },
];

describe("network diagram grouped by summary (1.44)", () => {
  it("all tasks: every task a box, open summaries without links left out", () => {
    const n = collapseNetwork(tasks, links, { level: 0 });
    expect(n.visible).toEqual(["a1", "a2", "b1", "c1", "c2", "b2", "loose"]);
    expect(n.boxOf.get("P1")).toBeNull();
    expect(n.maxSummaryLevel).toBe(2);
    expect(n.depth.get("c1")).toBe(3);
    expect(linksBetweenBoxes(links, n.boxOf)).toHaveLength(6);
  });

  it("top level: one box per phase, links between phases drawn once", () => {
    const n = collapseNetwork(tasks, links, { level: 1 });
    expect(n.visible).toEqual(["P1", "P2", "loose"]);
    expect(n.groups.get("P2")).toEqual(["b1", "C", "c1", "c2", "b2"]);
    expect(n.boxOf.get("c2")).toBe("P2");
    const box = linksBetweenBoxes(links, n.boxOf);
    expect(box.map((b) => [b.from, b.to, b.links.length])).toEqual([["P1", "P2", 2]]);
  });

  it("opening a phase shows its tasks, with its own summaries still closed", () => {
    const n = collapseNetwork(tasks, links, { level: 1, expanded: new Set(["P2"]) });
    expect(n.visible).toEqual(["P1", "b1", "C", "b2", "loose"]);
    const box = linksBetweenBoxes(links, n.boxOf).map((b) => `${b.from}>${b.to}:${b.links.length}`);
    expect(box).toEqual(["P1>b1:1", "P1>C:1", "b1>C:1", "C>b2:1"]);
    // Closing one by name, at any level.
    expect(collapseNetwork(tasks, links, { level: 0, collapsed: new Set(["C"]) }).visible).toEqual(["a1", "a2", "b1", "C", "b2", "loose"]);
  });

  it("a summary with links of its own is drawn when open", () => {
    const n = collapseNetwork(tasks, [...links, { from: "P1", to: "loose" }], { level: 0 });
    expect(n.visible).toContain("P1");
    expect(n.visible).not.toContain("P2");
  });

  it("opens at the deepest level that stays readable", () => {
    expect(defaultCollapseLevel(tasks, links, 10)).toBe(0);
    expect(defaultCollapseLevel(tasks, links, 6)).toBe(2);
    expect(defaultCollapseLevel(tasks, links, 5)).toBe(1);
    expect(defaultCollapseLevel(tasks, links, 3)).toBe(1);
    expect(defaultCollapseLevel(tasks, links, 1)).toBe(1);
    // No summaries: every task, however many.
    expect(defaultCollapseLevel([T("x"), T("y")], [], 1)).toBe(0);
  });

  it("survives a parent loop", () => {
    const n = collapseNetwork([T("x", "y"), T("y", "x"), T("z")], [], { level: 1 });
    expect(new Set(n.visible)).toEqual(new Set(["x", "y", "z"]));
  });
});

describe("a whole programme's layout (1.44)", () => {
  it("lays out 5,000 linked tasks quickly, and the view draws only what is in sight", () => {
    // 50 chains of 100 tasks, each task also linked to the next chain's task.
    const ids: string[] = [];
    const edges: { from: string; to: string }[] = [];
    for (let c = 0; c < 50; c++) {
      for (let i = 0; i < 100; i++) {
        const id = `t${c}-${i}`;
        ids.push(id);
        if (i > 0) edges.push({ from: `t${c}-${i - 1}`, to: id });
        if (c > 0 && i > 0 && i % 7 === 0) edges.push({ from: `t${c - 1}-${i - 1}`, to: id });
      }
    }
    const t0 = performance.now();
    const layout = layoutDependencyGraph(ids, edges);
    const ms = performance.now() - t0;
    expect(layout.nodes).toHaveLength(5000);
    expect(ms).toBeLessThan(3000);
    const layer = new Map(layout.nodes.map((n) => [n.id, n.layer]));
    expect(layer.get("t0-99")).toBe(99);
    for (const e of edges) expect(layer.get(e.to)!).toBeGreaterThan(layer.get(e.from)!);

    const view = { x: 0, y: 0, w: 1600, h: 900 };
    const drawn = layout.nodes.filter((n) => boxInView(n, view, 240));
    expect(drawn.length).toBeGreaterThan(10);
    expect(drawn.length).toBeLessThan(200);
    const byId = new Map(layout.nodes.map((n) => [n.id, n]));
    const lines = edges.filter((e) => linkInView(byId.get(e.from)!, byId.get(e.to)!, view, 240));
    expect(lines.length).toBeLessThan(400);
  });

  it("layers a long chain in one pass and puts a loop after everything else", () => {
    const chain = Array.from({ length: 3000 }, (_, i) => `n${i}`);
    const layers = assignLayers([...chain].reverse(), chain.slice(1).map((id, i) => ({ from: chain[i]!, to: id })));
    expect(layers.get("n2999")).toBe(2999);
    const loop = assignLayers(["a", "b", "c"], [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "c", to: "b" },
    ]);
    expect(loop.get("a")).toBe(0);
    expect(loop.get("b")).toBe(1);
    expect(loop.get("c")).toBe(1);
  });
});
