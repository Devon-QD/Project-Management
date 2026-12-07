import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GANTT_POPOUT_FEATURES,
  byeMessage,
  collapseIdsEqual,
  collapseMessage,
  fetchingMessage,
  freshMessage,
  ganttChannelName,
  ganttPopoutPath,
  ganttPopoutWindowName,
  helloMessage,
  isGanttSnapshot,
  openGanttPopout,
  parseGanttSync,
  presenceMessage,
  publishGanttDocked,
  resetGanttPopoutsForTests,
  sameScheduleData,
  selectMessage,
  showsSnapshot,
  snapshotMessage,
  subscribeGanttDocked,
  wantMessage,
  type GanttSnapshot,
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
      parseGanttSync({ v: 2, origin: "o", projectId: "p1" }, "p1")
    ).toBeNull();
    // A window from a build before 1.48.0 (day cells only).
    expect(parseGanttSync({ ...selectMessage("p1", "o1", "t1"), v: 1 }, "p1")).toBeNull();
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
    // Opened from the schedule: the pop-out takes this window's data (1.25).
    expect(open).toHaveBeenCalledWith(
      "/projects/p1/schedule/gantt?from=main",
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

  it("round-trips the 1.25 snapshot sharing messages", () => {
    const data: GanttSnapshot = {
      tasks: [],
      cpm: [],
      contractDeadlines: {},
      baselines: [],
      segments: {},
      linkWarnings: {},
      defaultScheduleMode: "auto",
    };
    expect(isGanttSnapshot(data)).toBe(true);
    expect(isGanttSnapshot({ tasks: [] })).toBe(false);
    expect(parseGanttSync(wantMessage("p1", "o1"), "p1")).toMatchObject({ type: "want" });
    const snap = parseGanttSync(snapshotMessage("p1", "o1", 1234, data), "p1");
    expect(snap).toMatchObject({ type: "snapshot", rev: 1234 });
    expect(snap && snap.type === "snapshot" ? snap.data.defaultScheduleMode : null).toBe("auto");
    // A broken snapshot or another project's is ignored.
    expect(parseGanttSync({ ...snapshotMessage("p1", "o1", 1, data), data: { tasks: 1 } }, "p1")).toBeNull();
    expect(parseGanttSync(snapshotMessage("p2", "o1", 1, data), "p1")).toBeNull();
    expect(parseGanttSync(fetchingMessage("p1", "o1", 99), "p1")).toMatchObject({ type: "fetching", until: 99 });
    expect(parseGanttSync(presenceMessage("p1", "o1", "main", false), "p1")).toMatchObject({
      type: "presence",
      role: "main",
      visible: false,
    });
    expect(parseGanttSync({ ...presenceMessage("p1", "o1", "main", true), role: "boss" }, "p1")).toBeNull();
  });

  it("names a snapshot's schedule and says when a re-render left it as it was (1.32.1)", () => {
    const data: GanttSnapshot = { tasks: [], cpm: [], contractDeadlines: {}, baselines: [], segments: {} };
    const named = parseGanttSync(snapshotMessage("p1", "o1", 5, data, "o1:5"), "p1");
    expect(named).toMatchObject({ type: "snapshot", rev: 5, cid: "o1:5" });
    // No name (the sender had edited what it holds): none is made up.
    const unnamed = parseGanttSync(snapshotMessage("p1", "o1", 5, data, null), "p1");
    expect(unnamed && "cid" in unnamed).toBe(false);
    expect(parseGanttSync({ ...snapshotMessage("p1", "o1", 5, data), cid: 7 }, "p1")).not.toHaveProperty("cid");
    expect(parseGanttSync(freshMessage("p1", "o1", 99, "o1:5"), "p1")).toEqual({
      v: 2,
      origin: "o1",
      projectId: "p1",
      type: "fresh",
      rev: 99,
      cid: "o1:5",
    });
    expect(parseGanttSync({ ...freshMessage("p1", "o1", 99, "x"), cid: "" }, "p1")).toBeNull();
    expect(parseGanttSync({ ...freshMessage("p1", "o1", 99, "x"), rev: "99" }, "p1")).toBeNull();
    expect(parseGanttSync(freshMessage("p2", "o1", 99, "x"), "p1")).toBeNull();
  });

  it("tells an unedited schedule from an edited one by identity (1.32.1)", () => {
    const tasks = [{ id: "t1" }] as unknown as GanttSnapshot["tasks"];
    const applied: GanttSnapshot = {
      tasks,
      cpm: [],
      contractDeadlines: {},
      baselines: [],
      segments: {},
      linkWarnings: {},
      defaultScheduleMode: null,
    };
    // What the window holds: the same objects, plus parts the snapshot left out.
    const held: GanttSnapshot = { ...applied, defaultScheduleMode: "manual", atRiskReasons: {}, cpmOverlay: [] };
    expect(showsSnapshot(held, applied)).toBe(true);
    expect(showsSnapshot({ ...held, tasks: [...tasks] }, applied)).toBe(false);
    expect(showsSnapshot({ ...held, linkWarnings: {} }, applied)).toBe(false);
    expect(showsSnapshot({ ...held, defaultScheduleMode: "auto" }, applied)).toBe(false);
    expect(showsSnapshot(null, applied)).toBe(false);
    expect(showsSnapshot(held, null)).toBe(false);
  });

  it("finds a page re-render that would change nothing shown (1.32.1)", () => {
    const shown: GanttSnapshot = {
      tasks: [{ id: "t1", name: "Dig", start: "2026-01-05" }] as unknown as GanttSnapshot["tasks"],
      cpm: [],
      contractDeadlines: { t1: "2026-02-01" },
      baselines: [],
      segments: {},
      overallocation: { cells: [], over: [] },
      linkWarnings: {},
      defaultScheduleMode: "manual",
    };
    const again = JSON.parse(JSON.stringify(shown)) as GanttSnapshot;
    expect(sameScheduleData(shown, again)).toBe(true);
    // Left out on the re-render: kept as shown, so not a change.
    expect(sameScheduleData(shown, { ...again, overallocation: undefined })).toBe(true);
    expect(sameScheduleData(shown, { ...again, defaultScheduleMode: null })).toBe(true);
    expect(sameScheduleData(shown, { ...again, defaultScheduleMode: "auto" })).toBe(false);
    expect(sameScheduleData(shown, { ...again, contractDeadlines: { t1: "2026-02-02" } })).toBe(false);
    const moved = JSON.parse(JSON.stringify(shown)) as GanttSnapshot;
    (moved.tasks[0] as unknown as { start: string }).start = "2026-01-06";
    expect(sameScheduleData(shown, moved)).toBe(false);
    expect(sameScheduleData(shown, { ...again, atRiskReasons: { t1: "late" } })).toBe(false);
  });

  it("opens the project pop-out from the schedule page with ?from=main", () => {
    expect(ganttPopoutPath("p1", "project", true)).toBe("/projects/p1/schedule/gantt?from=main");
    expect(ganttPopoutPath("m1", "master", true)).toBe(ganttPopoutPath("m1", "master"));
  });
});
