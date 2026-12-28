import { describe, expect, it } from "vitest";

import {
  CHAIN_LINK_CAP,
  arrowHead,
  buildLinkGraph,
  linkChain,
  linkEnds,
  linkGeometry,
  linkLabel,
  linkRoute,
  linksInRows,
  roundedPath,
  type BarBox,
  type LinkEdge,
} from "@/modules/schedule/gantt-links";

const ROW = 36;
/** Predecessor on row 0, 100–200px. */
const pred: BarBox = { left: 100, right: 200, y: ROW / 2 };
/** A successor bar on row 1. */
const on1 = (left: number, right: number): BarBox => ({ left, right, y: ROW * 1.5 });

describe("link ends", () => {
  it("joins the bar ends the type names", () => {
    expect(linkEnds("FS")).toEqual({ from: "finish", to: "start" });
    expect(linkEnds("SS")).toEqual({ from: "start", to: "start" });
    expect(linkEnds("FF")).toEqual({ from: "finish", to: "finish" });
    expect(linkEnds("SF")).toEqual({ from: "start", to: "finish" });
  });

  it("labels lag and lead the way people say them", () => {
    expect(linkLabel("FS", 0)).toBe("FS");
    expect(linkLabel("SS", 2)).toBe("SS +2d");
    expect(linkLabel("FS", -1)).toBe("FS -1d");
    expect(linkLabel("FF", -10)).toBe("FF -10d");
    expect(linkLabel("FS", 3, null, { unit: "ed", hours: 72 })).toBe("FS +3ed");
    expect(linkLabel("SS", 0, null, { unit: "eh", hours: -12 })).toBe("SS -12eh");
  });
});

describe("link routes: all four types", () => {
  it("FS with +2d lag runs pred finish → succ start with one vertical", () => {
    // Successor starts 40px (2 days at 20px) after the predecessor ends.
    const r = linkRoute("FS", pred, on1(240, 300), ROW);
    expect(r.route).toBe("direct");
    expect(r.entry).toBe(1);
    expect(r.points).toEqual([
      [200, 18],
      [210, 18],
      [210, 54],
      [240, 54],
    ]);
  });

  it("FS with a -1d lead points back in time and detours along the row boundary", () => {
    // Successor starts 20px before the predecessor finishes.
    const r = linkRoute("FS", pred, on1(180, 260), ROW);
    expect(r.route).toBe("detour");
    expect(r.points[0]).toEqual([200, 18]);
    expect(r.points[r.points.length - 1]).toEqual([180, 54]);
    // Out of the finish to the right, across the boundary between rows, in from the left.
    expect(r.points).toEqual([
      [200, 18],
      [210, 18],
      [210, 36],
      [170, 36],
      [170, 54],
      [180, 54],
    ]);
  });

  it("FS too tight for two stubs also detours", () => {
    const r = linkRoute("FS", pred, on1(205, 260), ROW);
    expect(r.route).toBe("detour");
  });

  it("SS leaves the predecessor's start leftwards and enters the successor's start", () => {
    const later = linkRoute("SS", pred, on1(240, 300), ROW);
    expect(later.route).toBe("direct");
    expect(later.points).toEqual([
      [100, 18],
      [90, 18],
      [90, 54],
      [240, 54],
    ]);
    // Successor starting earlier than the predecessor (lead): still one vertical, left of both.
    const earlier = linkRoute("SS", pred, on1(60, 300), ROW);
    expect(earlier.route).toBe("direct");
    expect(earlier.points).toEqual([
      [100, 18],
      [50, 18],
      [50, 54],
      [60, 54],
    ]);
  });

  it("FF reaches the successor's finish from the right", () => {
    const r = linkRoute("FF", pred, on1(240, 300), ROW);
    expect(r.route).toBe("direct");
    expect(r.entry).toBe(-1);
    expect(r.points).toEqual([
      [200, 18],
      [310, 18],
      [310, 54],
      [300, 54],
    ]);
    // Successor finishing before the predecessor (lead).
    const early = linkRoute("FF", pred, on1(120, 160), ROW);
    expect(early.points).toEqual([
      [200, 18],
      [210, 18],
      [210, 54],
      [160, 54],
    ]);
  });

  it("SF runs pred start → succ finish, detouring when the finish is later", () => {
    const before = linkRoute("SF", pred, on1(20, 80), ROW);
    expect(before.route).toBe("direct");
    expect(before.entry).toBe(-1);
    expect(before.points).toEqual([
      [100, 18],
      [90, 18],
      [90, 54],
      [80, 54],
    ]);
    const after = linkRoute("SF", pred, on1(240, 300), ROW);
    expect(after.route).toBe("detour");
    expect(after.points).toEqual([
      [100, 18],
      [90, 18],
      [90, 36],
      [310, 36],
      [310, 54],
      [300, 54],
    ]);
  });

  it("an upward link (successor above) detours along the boundary below the successor", () => {
    const low: BarBox = { left: 100, right: 200, y: ROW * 2.5 };
    const r = linkRoute("FS", low, { left: 150, right: 260, y: ROW / 2 }, ROW);
    expect(r.route).toBe("detour");
    expect(r.points).toContainEqual([210, 36]);
    expect(r.points[r.points.length - 1]).toEqual([150, 18]);
  });
});

describe("link geometry", () => {
  it("rounds every elbow and stops the line inside a tapered arrowhead", () => {
    const g = linkGeometry("FS", pred, on1(240, 300), { rowHeight: ROW });
    expect(g.d.startsWith("M200,18")).toBe(true);
    // Two elbows, two quadratic corners of radius 6.
    expect(g.d.match(/Q/g)).toHaveLength(2);
    expect(g.d).toContain("L204,18 Q210,18 210,24");
    expect(g.d).toContain("L210,48 Q210,54 216,54");
    // Line ends 3.6px short of the tip (inside the 6px arrowhead).
    expect(g.d.endsWith("L236.4,54")).toBe(true);
    expect(g.arrow.startsWith("M240,54")).toBe(true);
    expect(g.top).toBe(18);
    expect(g.bottom).toBe(54);
  });

  it("points the arrowhead left into a finish", () => {
    const g = linkGeometry("FF", pred, on1(240, 300), { rowHeight: ROW });
    expect(g.arrow).toBe(arrowHead(300, 54, -1));
    expect(g.arrow).toContain("L306,50.8");
    expect(g.labelAnchor).toBe("end");
  });

  it("places the label beside the last vertical run, in the successor's row", () => {
    const g = linkGeometry("SS", pred, on1(240, 300), { rowHeight: ROW });
    expect(g.labelX).toBe(93);
    expect(g.labelY).toBeCloseTo(54 - ROW * 0.32);
    expect(g.labelAnchor).toBe("start");
  });

  it("works in print units (mm) with smaller gap and radius", () => {
    const g = linkGeometry(
      "FS",
      { left: 10, right: 20, y: 2 },
      { left: 30, right: 40, y: 6 },
      { rowHeight: 4, gap: 1.5, radius: 0.8, arrowLength: 1, arrowHalfWidth: 0.5 }
    );
    expect(g.points[0]).toEqual([20, 2]);
    expect(g.points[g.points.length - 1]).toEqual([30, 6]);
    expect(g.d).toContain("Q");
  });

  it("clamps corner radius so short runs never overlap", () => {
    const d = roundedPath(
      [
        [0, 0],
        [4, 0],
        [4, 10],
        [10, 10],
      ],
      6
    );
    // First run is 4 long: its bend can only use 4.
    expect(d).toContain("L0,0 Q4,0 4,4");
    expect(roundedPath([[0, 0]], 6)).toBe("");
  });
});

describe("link chains", () => {
  const e = (pred: string, succ: string): LinkEdge => ({
    key: `${pred}>${succ}`,
    pred,
    succ,
  });
  // W → A → B → C → D, X → C, C → Y, side branches A → S and B → Z.
  const edges = [
    e("W", "A"),
    e("A", "B"),
    e("B", "C"),
    e("C", "D"),
    e("X", "C"),
    e("C", "Y"),
    e("A", "S"),
    e("B", "Z"),
  ];
  const graph = buildLinkGraph(edges);

  it("lights everything before and after a task, not side branches", () => {
    const c = linkChain(graph, { task: "C" });
    expect([...c.tasks].sort()).toEqual(["A", "B", "C", "D", "W", "X", "Y"]);
    expect([...c.links].sort()).toEqual(
      ["A>B", "B>C", "C>D", "C>Y", "W>A", "X>C"].sort()
    );
    expect(c.links.has("A>S")).toBe(false);
    expect(c.links.has("B>Z")).toBe(false);
    expect(c.truncated).toBe(false);
  });

  it("through a link: upstream of its predecessor, downstream of its successor", () => {
    const c = linkChain(graph, { link: e("B", "C") });
    expect([...c.links].sort()).toEqual(["A>B", "B>C", "C>D", "C>Y", "W>A"].sort());
    // X is another predecessor of C, not on the path through B → C.
    expect(c.tasks.has("X")).toBe(false);
  });

  it("a task with no links is a chain of one", () => {
    const c = linkChain(graph, { task: "lonely" });
    expect([...c.tasks]).toEqual(["lonely"]);
    expect(c.links.size).toBe(0);
  });

  it("survives cycles", () => {
    const g = buildLinkGraph([e("P", "Q"), e("Q", "R"), e("R", "P")]);
    const c = linkChain(g, { task: "P" });
    expect(c.links.size).toBe(3);
    expect(c.tasks.size).toBe(3);
  });

  it("caps very long chains, keeping the nearest links on both sides", () => {
    const line: LinkEdge[] = [];
    for (let i = 0; i < 2000; i++) line.push(e(`t${i}`, `t${i + 1}`));
    const c = linkChain(buildLinkGraph(line), { task: "t1000" });
    expect(c.truncated).toBe(true);
    expect(c.links.size).toBe(CHAIN_LINK_CAP);
    expect(c.links.has("t999>t1000")).toBe(true);
    expect(c.links.has("t1000>t1001")).toBe(true);
    // Breadth-first both ways: about half the cap each side.
    expect(c.links.has(`t${1000 - CHAIN_LINK_CAP / 2 + 1}>t${1000 - CHAIN_LINK_CAP / 2 + 2}`)).toBe(true);
    expect(c.links.has("t0>t1")).toBe(false);
    const small = linkChain(buildLinkGraph(line), { task: "t5" }, 3);
    expect(small.links.size).toBe(3);
  });
});

describe("links in the visible rows", () => {
  const links = [
    { key: "a", fromRow: 0, toRow: 2 },
    { key: "b", fromRow: 10, toRow: 12 },
    { key: "c", fromRow: 400, toRow: 3 },
    { key: "d", fromRow: 50, toRow: 60 },
  ];
  it("keeps links touching or crossing the window", () => {
    expect(linksInRows(links, 8, 20).map((l) => l.key)).toEqual(["b", "c"]);
    expect(linksInRows(links, 0, 0).map((l) => l.key)).toEqual(["a"]);
    expect(linksInRows(links, 60, 70).map((l) => l.key)).toEqual(["c", "d"]);
    expect(linksInRows(links, 5, 4)).toEqual([]);
  });
});
