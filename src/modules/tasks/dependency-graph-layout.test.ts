import { describe, expect, it } from "vitest";

import {
  assignLayers,
  edgePath,
  layoutDependencyGraph,
} from "@/modules/tasks/dependency-graph-layout";

describe("assignLayers", () => {
  it("places a chain left to right", () => {
    const layers = assignLayers(
      ["a", "b", "c"],
      [
        { from: "a", to: "b" },
        { from: "b", to: "c" },
      ]
    );
    expect(layers.get("a")).toBe(0);
    expect(layers.get("b")).toBe(1);
    expect(layers.get("c")).toBe(2);
  });

  it("pins cycle members without hanging", () => {
    const layers = assignLayers(
      ["a", "b"],
      [
        { from: "a", to: "b" },
        { from: "b", to: "a" },
      ]
    );
    expect(layers.has("a")).toBe(true);
    expect(layers.has("b")).toBe(true);
  });
});

describe("layoutDependencyGraph", () => {
  it("returns positions for every node", () => {
    const layout = layoutDependencyGraph(
      ["a", "b", "c"],
      [
        { from: "a", to: "b" },
        { from: "a", to: "c" },
      ]
    );
    expect(layout.nodes).toHaveLength(3);
    const byId = new Map(layout.nodes.map((n) => [n.id, n]));
    expect(byId.get("a")!.layer).toBe(0);
    expect(byId.get("b")!.layer).toBe(1);
    expect(byId.get("c")!.layer).toBe(1);
    expect(layout.width).toBeGreaterThan(0);
    expect(layout.height).toBeGreaterThan(0);
  });

  it("handles an empty graph", () => {
    const layout = layoutDependencyGraph([], []);
    expect(layout.nodes).toEqual([]);
  });
});

describe("edgePath", () => {
  it("starts at the predecessor right edge", () => {
    const d = edgePath({ x: 0, y: 0 }, { x: 200, y: 40 }, 100, 40);
    expect(d.startsWith("M100,20")).toBe(true);
    expect(d).toContain("200,60");
  });
});
