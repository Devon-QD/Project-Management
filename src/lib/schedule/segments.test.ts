import { describe, expect, it } from "vitest";

import {
  addPause,
  addWork,
  fitSegmentsToDates,
  finishForWorkDays,
  joinPieces,
  movePiece,
  normalizeSegments,
  pauseLabel,
  piecesOf,
  rangeLabel,
  rescheduleRemaining,
  segmentDayTest,
  segmentGaps,
  segmentWorkDays,
  shiftSegments,
  workBetween,
  type SegmentResult,
  type TaskSegment,
} from "@/lib/schedule/segments";

// Monday–Friday; February 2027 has no T&T fixed holidays. 1 Feb 2027 is a Monday.
const works = segmentDayTest(null);

function ok(r: SegmentResult | { error: string }): SegmentResult {
  if ("error" in r) throw new Error(r.error);
  return r;
}

const dates = (segs: readonly TaskSegment[]) => segs.map((s) => `${s.start}..${s.finish}`);

describe("working-day helpers", () => {
  it("adds and counts working days over weekends", () => {
    expect(addWork("2027-02-05", 1, works)).toBe("2027-02-08"); // Fri + 1 = Mon
    expect(addWork("2027-02-08", -1, works)).toBe("2027-02-05");
    expect(workBetween("2027-02-05", "2027-02-08", works)).toBe(1);
    // A day off reads as the next working day.
    expect(workBetween("2027-02-05", "2027-02-06", works)).toBe(1);
    expect(workBetween("2027-02-08", "2027-02-05", works)).toBe(-1);
  });

  it("reads a calendar with no working day as every day working", () => {
    const none = segmentDayTest({ weekdays: [false, false, false, false, false, false, false], exceptions: [] });
    expect(none("2027-02-06")).toBe(true);
  });
});

describe("normalizeSegments", () => {
  it("sorts, trims to working days and joins pieces that touch", () => {
    const out = normalizeSegments(
      [
        { start: "2027-02-15", finish: "2027-02-19", reason: "Rain" },
        { start: "2027-02-01", finish: "2027-02-06" }, // Sat trimmed
        { start: "2027-02-08", finish: "2027-02-09" }, // touches the first over the weekend
      ],
      works
    );
    expect(dates(out)).toEqual(["2027-02-01..2027-02-09", "2027-02-15..2027-02-19"]);
    expect(out[0]!.reason).toBeNull();
    expect(out[1]!.reason).toBe("Rain");
  });

  it("one piece (or none) is not split", () => {
    expect(normalizeSegments([{ start: "2027-02-01", finish: "2027-02-05" }], works)).toEqual([]);
    expect(normalizeSegments([{ start: "2027-02-06", finish: "2027-02-07" }], works)).toEqual([]);
    expect(normalizeSegments(null, works)).toEqual([]);
  });
});

describe("pieces, work days and gaps", () => {
  const segs: TaskSegment[] = [
    { start: "2027-02-01", finish: "2027-02-03" },
    { start: "2027-02-08", finish: "2027-02-09", reason: "Crane crew moved", source: "manual" },
  ];

  it("counts only the days in the pieces", () => {
    expect(segmentWorkDays(segs, works)).toBe(5);
    expect(piecesOf({ start: "2027-02-01", finish: "2027-02-05" }, null, works)).toHaveLength(1);
  });

  it("lists each pause with its working days and reason", () => {
    const [gap] = segmentGaps(segs, works);
    expect(gap).toMatchObject({ index: 1, start: "2027-02-04", finish: "2027-02-07", days: 2, reason: "Crane crew moved" });
    expect(gap).toMatchObject({ first: "2027-02-04", last: "2027-02-05" });
    expect(pauseLabel(gap!)).toBe("Paused 4–5 Feb: Crane crew moved");
  });

  it("words ranges across months and years", () => {
    expect(rangeLabel("2027-01-30", "2027-02-02")).toBe("30 Jan – 2 Feb");
    expect(rangeLabel("2026-12-30", "2027-01-02")).toBe("30 Dec 2026 – 2 Jan 2027");
    expect(rangeLabel("2027-01-12", "2027-01-12")).toBe("12 Jan");
  });
});

describe("addPause (Split here)", () => {
  const task = { start: "2027-02-01", finish: "2027-02-05" };

  it("splits a piece and moves the rest of the work later", () => {
    const r = ok(addPause(task, null, { from: "2027-02-03", days: 2, reason: "Rain" }, works));
    expect(dates(r.segments)).toEqual(["2027-02-01..2027-02-02", "2027-02-05..2027-02-09"]);
    expect(r.start).toBe("2027-02-01");
    expect(r.finish).toBe("2027-02-09");
    expect(r.segments[1]).toMatchObject({ reason: "Rain", source: "manual" });
    // Same work: 5 working days.
    expect(segmentWorkDays(r.segments, works)).toBe(5);
  });

  it("widens the pause when it starts on a later piece's first day or inside a pause", () => {
    const first = ok(addPause(task, null, { from: "2027-02-03", days: 1 }, works));
    const wider = ok(addPause(task, first.segments, { from: first.segments[1]!.start, days: 2, reason: "Rain" }, works));
    expect(segmentGaps(wider.segments, works)[0]!.days).toBe(3);
    const inGap = ok(addPause(task, first.segments, { from: "2027-02-03", days: 1 }, works));
    expect(segmentGaps(inGap.segments, works)[0]!.days).toBe(2);
  });

  it("refuses the first day, days after the finish and silly lengths", () => {
    expect(addPause(task, null, { from: "2027-02-01", days: 1 }, works)).toHaveProperty("error");
    expect(addPause(task, null, { from: "2027-02-10", days: 1 }, works)).toHaveProperty("error");
    expect(addPause(task, null, { from: "2027-02-03", days: 0 }, works)).toHaveProperty("error");
    expect(addPause({ start: null, finish: null }, null, { from: "2027-02-03", days: 1 }, works)).toHaveProperty("error");
  });
});

describe("joinPieces and movePiece", () => {
  const segs: TaskSegment[] = [
    { start: "2027-02-01", finish: "2027-02-02" },
    { start: "2027-02-05", finish: "2027-02-09", reason: "Rain" },
    { start: "2027-02-12", finish: "2027-02-12", reason: "Inspection" },
  ];

  it("join removes the pause and pulls the later work in", () => {
    const r = ok(joinPieces(segs, 1, works));
    expect(dates(r.segments)).toEqual(["2027-02-01..2027-02-05", "2027-02-10..2027-02-10"]);
    expect(segmentWorkDays(r.segments, works)).toBe(segmentWorkDays(segs, works));
    // The second pause keeps its working days and reason.
    expect(segmentGaps(r.segments, works)[0]).toMatchObject({ days: 2, reason: "Inspection" });
  });

  it("dragging a later piece widens the pause before it and moves the rest with it", () => {
    const r = ok(movePiece(segs, 1, 2, works));
    expect(dates(r.segments)).toEqual(["2027-02-01..2027-02-02", "2027-02-09..2027-02-11", "2027-02-16..2027-02-16"]);
    expect(r.finish).toBe("2027-02-16");
  });

  it("dragging a piece back against its neighbour joins them", () => {
    const r = ok(movePiece(segs, 1, -10, works));
    expect(dates(r.segments)).toEqual(["2027-02-01..2027-02-05", "2027-02-10..2027-02-10"]);
    const last = ok(movePiece(segs, 2, -2, works));
    expect(dates(last.segments)).toEqual(["2027-02-01..2027-02-02", "2027-02-05..2027-02-10"]);
  });

  it("joining the only pause leaves the task in one piece", () => {
    const two = segs.slice(0, 2);
    const r = ok(joinPieces(two, 1, works));
    expect(r.segments).toEqual([]);
    expect(r).toMatchObject({ start: "2027-02-01", finish: "2027-02-05" });
  });

  it("refuses the first piece and unsplit tasks", () => {
    expect(movePiece(segs, 0, 1, works)).toHaveProperty("error");
    expect(joinPieces([], 1, works)).toHaveProperty("error");
  });
});

describe("fitSegmentsToDates (the task moves or is resized)", () => {
  const segs: TaskSegment[] = [
    { start: "2027-02-01", finish: "2027-02-02" },
    { start: "2027-02-04", finish: "2027-02-05", reason: "Rain" },
  ];
  const from = { start: "2027-02-01", finish: "2027-02-05" };

  it("a move keeps every pause in working days", () => {
    const r = fitSegmentsToDates(segs, from, { start: "2027-02-03", finish: "2027-02-07" }, works)!;
    // Moved 2 working days: the pause stays 1 working day long (Fri), over the weekend.
    expect(dates(r.segments)).toEqual(["2027-02-03..2027-02-04", "2027-02-08..2027-02-09"]);
    expect(r).toMatchObject({ start: "2027-02-03", finish: "2027-02-09" });
    expect(r.segments[1]!.reason).toBe("Rain");
    expect(segmentGaps(r.segments, works)[0]!.days).toBe(1);
  });

  it("a later finish grows the last piece; an earlier one drops pieces past it", () => {
    const longer = fitSegmentsToDates(segs, from, { start: "2027-02-01", finish: "2027-02-09" }, works)!;
    expect(dates(longer.segments)).toEqual(["2027-02-01..2027-02-02", "2027-02-04..2027-02-09"]);
    const shorter = fitSegmentsToDates(segs, from, { start: "2027-02-01", finish: "2027-02-02" }, works)!;
    expect(shorter.segments).toEqual([]);
    expect(shorter.finish).toBe("2027-02-02");
  });

  it("a later start shrinks the first piece", () => {
    const r = fitSegmentsToDates(segs, from, { start: "2027-02-02", finish: "2027-02-05" }, works)!;
    expect(dates(r.segments)).toEqual(["2027-02-02..2027-02-02", "2027-02-04..2027-02-05"]);
  });

  it("returns null for an unsplit task", () => {
    expect(fitSegmentsToDates([], from, { start: "2027-02-03", finish: "2027-02-07" }, works)).toBeNull();
  });

  it("shiftSegments moves every piece by working days", () => {
    expect(dates(shiftSegments(segs, 3, works))).toEqual(["2027-02-04..2027-02-05", "2027-02-09..2027-02-10"]);
  });
});

describe("finishForWorkDays", () => {
  const segs: TaskSegment[] = [
    { start: "2027-02-01", finish: "2027-02-02" },
    { start: "2027-02-04", finish: "2027-02-05" },
  ];
  it("counts work inside the pieces and grows past the last", () => {
    expect(finishForWorkDays(segs, 3, works)).toBe("2027-02-04");
    expect(finishForWorkDays(segs, 4, works)).toBe("2027-02-05");
    expect(finishForWorkDays(segs, 6, works)).toBe("2027-02-09");
  });
});

describe("rescheduleRemaining", () => {
  const task = { start: "2027-02-01", finish: "2027-02-12" }; // 10 working days

  it("moves the work not done after the status date and splits there", () => {
    const r = ok(rescheduleRemaining({ ...task, progress: 20, statusDate: "2027-02-05" }, works));
    // 2 days done (1–2 Feb), 8 left, resuming Mon 8 Feb.
    expect(dates(r.segments)).toEqual(["2027-02-01..2027-02-02", "2027-02-08..2027-02-17"]);
    expect(segmentWorkDays(r.segments, works)).toBe(10);
    expect(r.segments[1]!.reason).toMatch(/status date \(5 Feb 2027\)/);
  });

  it("keeps later pauses", () => {
    const segs: TaskSegment[] = [
      { start: "2027-02-01", finish: "2027-02-05" },
      { start: "2027-02-10", finish: "2027-02-12", reason: "Inspection" },
    ];
    const r = ok(rescheduleRemaining({ ...task, segments: segs, progress: 20, statusDate: "2027-02-04" }, works));
    expect(dates(r.segments)).toEqual(["2027-02-01..2027-02-02", "2027-02-05..2027-02-09", "2027-02-12..2027-02-16"]);
    expect(segmentGaps(r.segments, works)[1]).toMatchObject({ days: 2, reason: "Inspection" });
  });

  it("nothing done moves the whole task", () => {
    const r = ok(rescheduleRemaining({ ...task, progress: 0, statusDate: "2027-02-03" }, works));
    expect(r.segments).toEqual([]);
    expect(r).toMatchObject({ start: "2027-02-04", finish: "2027-02-17" });
  });

  it("refuses tasks that are on track, finished or not started", () => {
    expect(rescheduleRemaining({ ...task, progress: 50, statusDate: "2027-02-05" }, works)).toHaveProperty("error");
    expect(rescheduleRemaining({ ...task, progress: 100, statusDate: "2027-02-05" }, works)).toHaveProperty("error");
    expect(rescheduleRemaining({ ...task, progress: 0, statusDate: "2027-01-20" }, works)).toHaveProperty("error");
  });
});
