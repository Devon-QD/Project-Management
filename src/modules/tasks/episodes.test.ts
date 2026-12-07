import { describe, expect, it } from "vitest";

import {
  astDay,
  compareEpisodeSnaps,
  daysPastTarget,
  episodeDatesProblem,
  episodeEntries,
  episodeHeadline,
  episodeOverlaps,
  reminderDue,
  snapEpisode,
  statusAfterBlocked,
  type TaskRiskEpisode,
} from "@/modules/tasks/episodes";
import type { TaskStatusUpdate } from "@/modules/tasks/store";

function episode(p: Partial<TaskRiskEpisode> = {}): TaskRiskEpisode {
  return {
    id: "ep-1",
    org_id: "org-1",
    project_id: "p1",
    task_id: "t1",
    level: "at_risk",
    since: "2026-11-02",
    target: "2026-11-20",
    target_moves: 0,
    source: "health",
    prior_status: "in_progress",
    opened_by: "u1",
    opened_by_name: "Pat",
    opened_at: "2026-11-02T14:00:00.000Z",
    closed_on: null,
    closed_at: null,
    closed_by: null,
    closed_by_name: null,
    close_reason: null,
    heads_up_on: null,
    reminded_on: null,
    reminder_count: 0,
    ...p,
  };
}

let seq = 0;
/** An entry written at noon AST (16:00 UTC) on `day`. */
function entry(day: string, p: Partial<TaskStatusUpdate> = {}): TaskStatusUpdate {
  seq += 1;
  return {
    id: `u${seq}`,
    org_id: "org-1",
    project_id: "p1",
    task_id: "t1",
    pulse: "at_risk",
    summary: `note ${seq}`,
    author_id: "u1",
    author_name: "Pat",
    created_at: `${day}T16:00:00.000Z`,
    episode_id: "ep-1",
    target_date: null,
    entry_kind: "note",
    ...p,
  };
}

const TASK = { id: "t1", title: "Pour slab", wbs_code: "1.2", assignee_name: "Sam" };

describe("episode dates", () => {
  it("needs a target unless told otherwise, not in the past and not before the start", () => {
    const today = "2026-12-07";
    expect(episodeDatesProblem({ since: today, target: null, today })).toBe("Pick a back-on-track date.");
    expect(episodeDatesProblem({ since: today, target: null, today, requireTarget: false })).toBeNull();
    expect(episodeDatesProblem({ since: today, target: "2026-12-06", today })).toMatch(/past/);
    expect(episodeDatesProblem({ since: "2026-12-08", target: "2026-12-20", today })).toMatch(/future/);
    expect(episodeDatesProblem({ since: "2026-12-01", target: "2026-12-07", today })).toBeNull();
    expect(episodeDatesProblem({ since: "12/01/2026", target: "2026-12-07", today })).toMatch(/started/);
    expect(episodeDatesProblem({ since: null, target: "2026-13-40", today })).toMatch(/back-on-track/);
  });

  it("uses the Trinidad and Tobago day (UTC−4)", () => {
    expect(astDay("2026-12-08T03:30:00.000Z")).toBe("2026-12-07");
    expect(astDay("2026-12-08T04:30:00.000Z")).toBe("2026-12-08");
  });

  it("overlaps a period when it started by its end and wasn't over before its start", () => {
    expect(episodeOverlaps(episode(), "2026-11-01", "2026-11-30")).toBe(true);
    expect(episodeOverlaps(episode({ since: "2026-12-01" }), "2026-11-01", "2026-11-30")).toBe(false);
    expect(episodeOverlaps(episode({ closed_on: "2026-10-31", since: "2026-10-01" }), "2026-11-01", "2026-11-30")).toBe(false);
    expect(episodeOverlaps(episode({ closed_on: "2026-11-01", since: "2026-10-01" }), "2026-11-01", "2026-11-30")).toBe(true);
  });

  it("counts days past the target", () => {
    expect(daysPastTarget("2026-11-20", "2026-11-20")).toBe(0);
    expect(daysPastTarget("2026-11-20", "2026-11-23")).toBe(3);
    expect(daysPastTarget(null, "2026-11-23")).toBe(0);
  });

  it("goes back to the status before Blocked, or In progress", () => {
    expect(statusAfterBlocked("todo")).toBe("todo");
    expect(statusAfterBlocked("in_progress")).toBe("in_progress");
    expect(statusAfterBlocked(null)).toBe("in_progress");
    expect(statusAfterBlocked("blocked")).toBe("in_progress");
    expect(statusAfterBlocked("done")).toBe("in_progress");
  });

  it("describes where it stands", () => {
    const ep = episode({ target: "2026-11-20" });
    expect(episodeHeadline(ep, "2026-11-19")).toEqual({
      title: "At risk since 2026-11-02",
      due: "Back on track by 2026-11-20 · tomorrow",
      late: false,
    });
    expect(episodeHeadline(ep, "2026-11-22").due).toBe("Back on track by 2026-11-20 · 2 days past");
    expect(episodeHeadline(ep, "2026-11-22").late).toBe(true);
    expect(episodeHeadline(episode({ target: null }), "2026-11-22").due).toBe("No back-on-track date yet");
  });
});

describe("reminderDue", () => {
  const ep = episode({ target: "2026-11-20" });
  it("gives the assignee a heads-up the day before, once", () => {
    expect(reminderDue(ep, "2026-11-18")).toBeNull();
    expect(reminderDue(ep, "2026-11-19")).toBe("heads_up");
    expect(reminderDue({ ...ep, heads_up_on: "2026-11-19" }, "2026-11-19")).toBeNull();
    expect(reminderDue(ep, "2026-11-20")).toBeNull();
  });

  it("tells the team the morning after the target, then weekly", () => {
    expect(reminderDue(ep, "2026-11-21")).toBe("overdue");
    const told = { ...ep, reminded_on: "2026-11-21" };
    expect(reminderDue(told, "2026-11-21")).toBeNull();
    expect(reminderDue(told, "2026-11-27")).toBeNull();
    expect(reminderDue(told, "2026-11-28")).toBe("overdue");
  });

  it("starts again after the date moves, and stops when closed or without a date", () => {
    // Reminded for the old date; the new date (Dec 1) has passed too.
    expect(reminderDue({ ...ep, target: "2026-12-01", reminded_on: "2026-11-21" }, "2026-12-02")).toBe("overdue");
    expect(reminderDue({ ...ep, closed_on: "2026-11-20" }, "2026-11-25")).toBeNull();
    expect(reminderDue({ ...ep, target: null }, "2026-11-25")).toBeNull();
  });
});

describe("snapEpisode (report)", () => {
  const period = { from: "2026-11-01", to: "2026-11-30" };

  it("keeps the period's entries and the state at its end", () => {
    const entries = [
      entry("2026-10-28", { entry_kind: "open", target_date: "2026-11-10", summary: "Steel late" }),
      entry("2026-11-05", { entry_kind: "target", target_date: "2026-11-20", summary: "Supplier slipped" }),
      entry("2026-11-12", { pulse: "blocked", entry_kind: "level", target_date: "2026-11-20", summary: "Crane down" }),
      entry("2026-12-03", { entry_kind: "target", target_date: "2026-12-15", summary: "Later move" }),
    ];
    const snap = snapEpisode({
      episode: episode({ since: "2026-10-28", level: "blocked", target: "2026-12-15", target_moves: 2 }),
      entries,
      task: TASK,
      period,
      asOf: "2026-12-07",
    })!;
    expect(snap).toMatchObject({
      title: "Pour slab",
      wbs: "1.2",
      assignee: "Sam",
      level: "blocked",
      since: "2026-10-28",
      target: "2026-11-20",
      targetMoves: 1,
      open: true,
      closedOn: null,
      daysPast: 10,
      openingNote: "Steel late",
    });
    expect(snap.entries.map((e) => [e.date, e.kind, e.note])).toEqual([
      ["2026-11-05", "target", "Supplier slipped"],
      ["2026-11-12", "level", "Crane down"],
    ]);
  });

  it("shows how it ended when it closed inside the period", () => {
    const snap = snapEpisode({
      episode: episode({ closed_on: "2026-11-18", close_reason: "on_track" }),
      entries: [
        entry("2026-11-02", { entry_kind: "open", target_date: "2026-11-20" }),
        entry("2026-11-18", { pulse: "on_track", entry_kind: "close", summary: "Steel arrived" }),
      ],
      task: TASK,
      period,
      asOf: "2026-12-07",
    })!;
    expect(snap).toMatchObject({ open: false, closedOn: "2026-11-18", closeReason: "on_track", daysPast: 0 });
    expect(snap.entries.at(-1)).toMatchObject({ kind: "close", level: null, note: "Steel arrived" });
  });

  it("is still open in a report made before it closed, and absent outside the period", () => {
    const ep = episode({ closed_on: "2026-11-25", close_reason: "on_track" });
    const early = snapEpisode({ episode: ep, entries: [], task: TASK, period, asOf: "2026-11-15" })!;
    expect(early.open).toBe(true);
    expect(snapEpisode({ episode: ep, entries: [], task: TASK, period: { from: "2026-12-01", to: "2026-12-31" }, asOf: "2026-12-31" })).toBeNull();
  });

  it("turns mention markup into plain text", () => {
    const snap = snapEpisode({
      episode: episode(),
      entries: [entry("2026-11-03", { entry_kind: "open", summary: "Ask @[Sam](u2)" })],
      task: TASK,
      period,
      asOf: "2026-12-01",
      plain: (s) => s.replace(/@\[([^\]]+)\]\([^)]+\)/g, "@$1"),
    })!;
    expect(snap.entries[0]!.note).toBe("Ask @Sam");
  });

  it("orders open ones first, most days past first", () => {
    const base = snapEpisode({ episode: episode(), entries: [], task: TASK, period, asOf: "2026-12-07" })!;
    const closed = { ...base, open: false, daysPast: 0, title: "A" };
    const late = { ...base, daysPast: 9, title: "B" };
    const lesser = { ...base, daysPast: 2, title: "C" };
    expect([closed, lesser, late].sort(compareEpisodeSnaps).map((s) => s.title)).toEqual(["B", "C", "A"]);
  });

  it("lists an episode's entries oldest first", () => {
    const a = entry("2026-11-03", { id: "a" });
    const b = entry("2026-11-01", { id: "b" });
    const other = entry("2026-11-02", { id: "c", episode_id: "ep-2" });
    expect(episodeEntries([a, other, b], "ep-1").map((u) => u.id)).toEqual(["b", "a"]);
  });
});
