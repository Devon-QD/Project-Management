import { describe, expect, it } from "vitest";

import { sameData } from "./same-data";

describe("sameData", () => {
  it("compares primitives by value, NaN included", () => {
    expect(sameData(1, 1)).toBe(true);
    expect(sameData("a", "a")).toBe(true);
    expect(sameData(null, null)).toBe(true);
    expect(sameData(undefined, undefined)).toBe(true);
    expect(sameData(NaN, NaN)).toBe(true);
    expect(sameData(1, "1")).toBe(false);
    expect(sameData(null, undefined)).toBe(false);
    expect(sameData(0, null)).toBe(false);
    expect(sameData({}, null)).toBe(false);
  });

  it("compares arrays and plain objects by content, in any key order", () => {
    expect(sameData([1, [2, { a: 3 }]], [1, [2, { a: 3 }]])).toBe(true);
    expect(sameData({ a: 1, b: { c: [1, 2] } }, { b: { c: [1, 2] }, a: 1 })).toBe(true);
    expect(sameData([1, 2], [1, 2, 3])).toBe(false);
    expect(sameData([1, 2], [2, 1])).toBe(false);
    expect(sameData({ a: 1 }, { a: 2 })).toBe(false);
    expect(sameData({ a: 1 }, { b: 1 })).toBe(false);
    expect(sameData([], {})).toBe(false);
    expect(sameData({}, [])).toBe(false);
    expect(sameData(Object.create(null), {})).toBe(false);
    expect(sameData({ a: 1, b: 2 }, { a: 1 })).toBe(false);
    expect(sameData({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });

  it("treats a missing key and an undefined one as different", () => {
    expect(sameData({ a: undefined }, {})).toBe(false);
    expect(sameData({ a: undefined, b: 1 }, { b: 1, c: undefined })).toBe(false);
  });

  it("compares typed arrays, Dates, Maps and Sets by content", () => {
    expect(sameData(new Int32Array([1, 2]), new Int32Array([1, 2]))).toBe(true);
    expect(sameData(new Int32Array([1, 2]), new Int32Array([1, 3]))).toBe(false);
    expect(sameData(new Int32Array([1]), new Float64Array([1]))).toBe(false);
    expect(sameData(new Date(5), new Date(5))).toBe(true);
    expect(sameData(new Date(5), new Date(6))).toBe(false);
    expect(sameData(new Map([["a", { x: 1 }]]), new Map([["a", { x: 1 }]]))).toBe(true);
    expect(sameData(new Map([["a", 1]]), new Map([["b", 1]]))).toBe(false);
    expect(sameData(new Set([1, 2]), new Set([2, 1]))).toBe(true);
    expect(sameData(new Set([1, 2]), new Set([1, 3]))).toBe(false);
  });

  it("does not look inside class instances", () => {
    class Box {
      constructor(public v: number) {}
    }
    expect(sameData(new Box(1), new Box(1))).toBe(false);
    const one = new Box(1);
    expect(sameData(one, one)).toBe(true);
  });

  it("finds one changed field in a large schedule and accepts an equal copy", () => {
    const tasks = Array.from({ length: 5000 }, (_, i) => ({
      id: `t${i}`,
      name: `Task ${i}`,
      start: "2026-01-01",
      finish: "2026-02-01",
      progress: i % 100,
      predecessors: [{ id: `t${i - 1}`, type: "FS", lag: 0 }],
      custom: null,
    }));
    const copy = JSON.parse(JSON.stringify(tasks)) as typeof tasks;
    expect(sameData(tasks, copy)).toBe(true);
    copy[4321]!.predecessors[0]!.lag = 2;
    expect(sameData(tasks, copy)).toBe(false);
  });
});
