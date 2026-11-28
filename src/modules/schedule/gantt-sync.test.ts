import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GANTT_POPOUT_FEATURES,
  byeMessage,
  collapseIdsEqual,
  collapseMessage,
  ganttChannelName,
  ganttPopoutPath,
  ganttPopoutWindowName,
  helloMessage,
  openGanttPopout,
  parseGanttSync,
  publishGanttDocked,
  resetGanttPopoutsForTests,
  selectMessage,
  subscribeGanttDocked,
} from "@/modules/schedule/gantt-sync";

describe("gantt sync", () => {
  afterEach(() => {
    resetGanttPopoutsForTests();
    vi.unstubAllGlobals();
  });

  it("scopes the channel and pop-out URL to one project", () => {
    expect(ganttChannelName("p1")).toBe("pm-tu:gantt:p1");
    expect(ganttPopoutPath("p1")).toBe("/projects/p1/schedule/gantt");
    expect(ganttPopoutWindowName("p1")).not.toBe(ganttPopoutWindowName("p2"));
  });

  it("scopes master pop-outs separately from project schedule", () => {
    expect(ganttChannelName("m1", "master")).toBe("pm-tu:gantt:master:m1");
    expect(ganttPopoutPath("m1", "master")).toBe("/masters/m1/gantt");
    expect(ganttPopoutWindowName("m1", "master")).not.toBe(
      ganttPopoutWindowName("m1")
    );
    expect(ganttPopoutWindowName("m1", "master")).not.toBe(
      ganttPopoutWindowName("m2", "master")
    );
  });

  it("accepts select/hello for the same project only", () => {
    const sel = selectMessage("p1", "o1", "t1");
    expect(parseGanttSync(sel, "p1")).toEqual(sel);
    expect(parseGanttSync(sel, "p2")).toBeNull();
    expect(parseGanttSync(helloMessage("p1", "o2"), "p1")?.type).toBe("hello");
    expect(
      parseGanttSync({ v: 1, origin: "o", projectId: "p1" }, "p1")
    ).toBeNull();
    expect(parseGanttSync(selectMessage("p1", "o1", null), "p1")?.type).toBe(
      "select"
    );
    const coll = collapseMessage("p1", "o1", ["a", "b"]);
    expect(parseGanttSync(coll, "p1")).toEqual(coll);
    expect(parseGanttSync(coll, "p2")).toBeNull();
    expect(parseGanttSync(byeMessage("p1", "o1"), "p1")?.type).toBe("bye");
    expect(collapseIdsEqual(["a", "b"], new Set(["b", "a"]))).toBe(true);
    expect(collapseIdsEqual(["a"], ["a", "b"])).toBe(false);
  });

  it("focuses an existing pop-out instead of opening another", () => {
    const focus = vi.fn();
    const win = { closed: false, focus } as unknown as Window;
    const open = vi.fn(() => win);
    vi.stubGlobal("window", { open });
    const first = openGanttPopout("p1");
    const second = openGanttPopout("p1");
    expect(open).toHaveBeenCalledTimes(1);
    expect(first).toBe(win);
    expect(second).toBe(win);
    expect(focus).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(
      ganttPopoutPath("p1"),
      ganttPopoutWindowName("p1"),
      GANTT_POPOUT_FEATURES
    );
  });

  it("opens a distinct master pop-out window", () => {
    const focus = vi.fn();
    const win = { closed: false, focus } as unknown as Window;
    const open = vi.fn(() => win);
    vi.stubGlobal("window", { open });
    const first = openGanttPopout("m1", "master");
    const second = openGanttPopout("m1", "master");
    expect(open).toHaveBeenCalledTimes(1);
    expect(first).toBe(win);
    expect(second).toBe(win);
    expect(open).toHaveBeenCalledWith(
      ganttPopoutPath("m1", "master"),
      ganttPopoutWindowName("m1", "master"),
      GANTT_POPOUT_FEATURES
    );
  });

  it("replays docked state to late subscribers", () => {
    const first = vi.fn();
    const second = vi.fn();
    const off = subscribeGanttDocked(first);
    expect(first).toHaveBeenCalledWith(false);
    publishGanttDocked(true);
    expect(first).toHaveBeenCalledWith(true);
    subscribeGanttDocked(second);
    expect(second).toHaveBeenCalledWith(true);
    off();
  });
});
