import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GANTT_SPLIT_DEFAULT,
  GANTT_SPLIT_MAX,
  GANTT_SPLIT_MIN,
  clampGanttSplit,
  ganttSplitStorageKey,
  readGanttSplit,
  splitFromPointer,
  writeGanttSplit,
} from "@/modules/schedule/gantt-split";

function mockStorage() {
  const store = new Map<string, string>();
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    clear: () => store.clear(),
  };
  vi.stubGlobal("localStorage", localStorage);
  return localStorage;
}

describe("gantt split", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    mockStorage();
  });

  it("clamps to the 18–72 band and defaults on junk", () => {
    expect(clampGanttSplit(0.4)).toBe(GANTT_SPLIT_DEFAULT);
    expect(clampGanttSplit(0)).toBe(GANTT_SPLIT_MIN);
    expect(clampGanttSplit(1)).toBe(GANTT_SPLIT_MAX);
    expect(clampGanttSplit(Number.NaN)).toBe(GANTT_SPLIT_DEFAULT);
  });

  it("maps pointer x to a ratio (drag left = more chart)", () => {
    expect(splitFromPointer(200, 0, 1000)).toBe(0.2);
    expect(splitFromPointer(400, 0, 1000)).toBe(GANTT_SPLIT_DEFAULT);
    expect(splitFromPointer(10, 0, 1000)).toBe(GANTT_SPLIT_MIN);
  });

  it("persists per project", () => {
    writeGanttSplit("p1", 0.55);
    writeGanttSplit("p2", 0.25);
    expect(localStorage.getItem(ganttSplitStorageKey("p1"))).toBe("0.550");
    expect(readGanttSplit("p1")).toBe(0.55);
    expect(readGanttSplit("p2")).toBe(0.25);
    expect(readGanttSplit("p3")).toBe(GANTT_SPLIT_DEFAULT);
  });
});
