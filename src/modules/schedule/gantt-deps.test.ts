import { describe, expect, it } from "vitest";

import {
  distanceToRoute,
  hitTestLinks,
  isCrossPackage,
  lagWords,
  linkInMode,
  linkXExtent,
  litChain,
  modeNeedsFocus,
  neighbourChain,
  relationshipSentence,
  workPackageResolver,
} from "@/modules/schedule/gantt-deps";
import { buildLinkGraph, linkChain, type LinkEdge, type Point } from "@/modules/schedule/gantt-links";

// a → b → c → d, and x → c (a second branch into c).
const edges: LinkEdge[] = [
  { key: "a>b", pred: "a", succ: "b" },
  { key: "b>c", pred: "b", succ: "c" },
  { key: "c>d", pred: "c", succ: "d" },
  { key: "x>c", pred: "x", succ: "c" },
];
const graph = buildLinkGraph(edges);

describe("dependency views", () => {
  it("lights only a task's own links in neighbours mode", () => {
    const n = neighbourChain(graph, "c");
    expect([...n.links].sort()).toEqual(["b>c", "c>d", "x>c"]);
    expect(neighbourChain(graph, "c", "up").links).toEqual(new Set(["b>c", "x>c"]));
    expect(neighbourChain(graph, "c", "down").links).toEqual(new Set(["c>d"]));
  });

  it("traces the whole chain upstream, downstream or both", () => {
    expect([...linkChain(graph, { task: "c" }).links].sort()).toEqual(["a>b", "b>c", "c>d", "x>c"]);
    expect([...linkChain(graph, { task: "c" }, 500, "up").links].sort()).toEqual(["a>b", "b>c", "x>c"]);
    expect([...linkChain(graph, { task: "b" }, 500, "down").links].sort()).toEqual(["b>c", "c>d"]);
    const lit = litChain({ graph, mode: "selected", direction: "down", focusTask: "b" });
    expect(lit && [...lit.links].sort()).toEqual(["b>c", "c>d"]);
    expect(litChain({ graph, mode: "neighbours", direction: "both", focusTask: null })).toBeNull();
  });

  it("draws each mode's pool, plus the lit chain", () => {
    const crit = { key: "k1", critical: true, cross: false };
    const plain = { key: "k2", critical: false, cross: false };
    const cross = { key: "k3", critical: false, cross: true };
    expect(linkInMode("all", plain, null)).toBe(true);
    expect(linkInMode("critical", crit, null)).toBe(true);
    expect(linkInMode("critical", plain, null)).toBe(false);
    expect(linkInMode("critical", plain, new Set(["k2"]))).toBe(true);
    expect(linkInMode("cross", cross, null)).toBe(true);
    expect(linkInMode("cross", plain, null)).toBe(false);
    expect(linkInMode("neighbours", plain, null)).toBe(false);
    expect(linkInMode("selected", plain, new Set(["k2"]))).toBe(true);
    expect(modeNeedsFocus("neighbours")).toBe(true);
    expect(modeNeedsFocus("critical")).toBe(false);
  });

  it("finds work packages at an outline level, safely on a cycle", () => {
    const parent: Record<string, string | null> = { p1: null, s1: "p1", t1: "s1", p2: null, t2: "p2", loop1: "loop2", loop2: "loop1" };
    const lvl1 = workPackageResolver((id) => parent[id], 1);
    expect(lvl1("t1")).toBe("p1");
    expect(lvl1("p1")).toBe("p1");
    const lvl2 = workPackageResolver((id) => parent[id], 2);
    expect(lvl2("t1")).toBe("s1");
    expect(lvl2("p2")).toBe("p2");
    expect(typeof lvl1("loop1")).toBe("string");
    expect(isCrossPackage({ pred: "t1", succ: "t2", iface: false }, lvl1)).toBe(true);
    expect(isCrossPackage({ pred: "t1", succ: "s1", iface: false }, lvl1)).toBe(false);
    expect(isCrossPackage({ pred: "t1", succ: "s1", iface: true }, lvl1)).toBe(true);
  });
});

describe("dependency geometry", () => {
  it("bounds a link's route without building it", () => {
    const pred = { left: 100, right: 200, y: 18 };
    const succ = { left: 260, right: 300, y: 54 };
    const fs = linkXExtent("FS", pred, succ);
    expect(fs.xMin).toBeLessThanOrEqual(200 - 10);
    expect(fs.xMax).toBeGreaterThanOrEqual(260 + 10);
    const ss = linkXExtent("SS", pred, succ);
    expect(ss.xMin).toBeLessThanOrEqual(100 - 10);
  });

  it("hit tests orthogonal routes, preferring lit links", () => {
    const routes: { key: string; points: Point[] }[] = [
      { key: "one", points: [[0, 0], [100, 0], [100, 50]] },
      { key: "two", points: [[0, 4], [100, 4]] },
    ];
    expect(distanceToRoute(routes[0]!.points, 50, 3)).toBe(3);
    expect(hitTestLinks(routes, 50, 1)?.key).toBe("one");
    expect(hitTestLinks(routes, 50, 2, 5, new Set(["two"]))?.key).toBe("two");
    expect(hitTestLinks(routes, 50, 40)).toBeNull();
  });
});

describe("relationship tooltip words", () => {
  it("says what the successor waits for", () => {
    expect(relationshipSentence("FS", 0, "Excavate")).toBe("Starts after “Excavate” finishes");
    expect(relationshipSentence("SS", 2, "Pour")).toBe("Starts when “Pour” starts, plus 2 days");
    expect(relationshipSentence("FF", -1, "Pour")).toBe("Finishes when “Pour” finishes, less 1 day");
    expect(relationshipSentence("SF", 0, "Shift A")).toBe("Finishes when “Shift A” starts");
  });

  it("says hour lags in hours", () => {
    expect(relationshipSentence("FS", 0, "Pour", 4)).toBe("Starts after “Pour” finishes, plus 4 hours");
    expect(relationshipSentence("FS", 0, "Pour", -1)).toBe("Starts after “Pour” finishes, less 1 hour");
    expect(relationshipSentence("FS", 0, "Pour", 0)).toBe("Starts after “Pour” finishes");
  });

  it("names lag and lead", () => {
    expect(lagWords(0)).toBeNull();
    expect(lagWords(3)).toBe("3d lag");
    expect(lagWords(-2)).toBe("2d lead");
    expect(lagWords(0, 4)).toBe("4h lag");
    expect(lagWords(1, -1.5)).toBe("1.5h lead");
    expect(lagWords(2, 0)).toBeNull();
    // Elapsed lags keep their unit (1.57).
    expect(lagWords(3, null, { unit: "ed", hours: 72 })).toBe("3 elapsed days lag");
    expect(lagWords(0, null, { unit: "eh", hours: -12 })).toBe("12 elapsed hours lead");
    expect(relationshipSentence("FS", 3, "Pour", null, { unit: "ed", hours: 24 })).toBe(
      "Starts after “Pour” finishes, plus 1 elapsed day"
    );
  });
});
