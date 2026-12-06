import { describe, expect, it } from "vitest";

import {
  formatPredecessorsCell,
  indentParent,
  insertNode,
  outdentPlan,
  parseDateCell,
  parseDurationCell,
  parsePasteBlock,
  parsePredecessorsCell,
  positionalCodes,
  renumberedCodes,
  type OutlineNode,
} from "@/modules/schedule/grid-entry";

describe("parseDurationCell", () => {
  it("reads days, hours, weeks and months as Project counts them", () => {
    expect(parseDurationCell("5")).toEqual({ ok: true, milestone: false, duration: "5", days: 5 });
    expect(parseDurationCell("5d")).toMatchObject({ duration: "5", days: 5 });
    expect(parseDurationCell("5 days")).toMatchObject({ duration: "5", days: 5 });
    expect(parseDurationCell("2w")).toMatchObject({ duration: "10", days: 10 });
    expect(parseDurationCell("1mo")).toMatchObject({ duration: "20", days: 20 });
    expect(parseDurationCell("4h")).toMatchObject({ duration: "4h", days: 0.5 });
    expect(parseDurationCell("1.5d")).toMatchObject({ duration: "12h", days: 1.5 });
    expect(parseDurationCell("1,5d", 7.5)).toMatchObject({ duration: "11.25h", days: 1.5 });
    expect(parseDurationCell("3d?")).toMatchObject({ duration: "3", days: 3 });
  });

  it("makes a milestone of a zero", () => {
    expect(parseDurationCell("0")).toEqual({ ok: true, milestone: true });
    expect(parseDurationCell("0d")).toEqual({ ok: true, milestone: true });
  });

  it("reads elapsed durations (1.36) and refuses words and blanks", () => {
    expect(parseDurationCell("3ed")).toEqual({ ok: true, milestone: false, duration: "3", days: 3, elapsed: true });
    expect(parseDurationCell("36eh")).toEqual({ ok: true, milestone: false, duration: "36h", days: 1.5, elapsed: true });
    expect(parseDurationCell("1ew")).toMatchObject({ ok: true, duration: "7", elapsed: true });
    expect(parseDurationCell("soon")).toMatchObject({ ok: false });
    expect(parseDurationCell("")).toMatchObject({ ok: false });
    expect(parseDurationCell("-2d")).toMatchObject({ ok: false });
  });
});

describe("parseDateCell", () => {
  it("reads ISO, the table's own form and numbers day first", () => {
    expect(parseDateCell("2027-02-01")).toBe("2027-02-01");
    expect(parseDateCell("01 Feb 2027")).toBe("2027-02-01");
    expect(parseDateCell("1 Feb 27")).toBe("2027-02-01");
    expect(parseDateCell("1-Feb-2027")).toBe("2027-02-01");
    expect(parseDateCell("Mon 01 Feb 2027")).toBe("2027-02-01");
    expect(parseDateCell("Feb 1, 2027")).toBe("2027-02-01");
    expect(parseDateCell("1 September 2027")).toBe("2027-09-01");
    expect(parseDateCell("1/2/2027")).toBe("2027-02-01");
    expect(parseDateCell("1.2.27")).toBe("2027-02-01");
  });

  it("refuses what is not a real date", () => {
    expect(parseDateCell("31/2/2027")).toBeNull();
    expect(parseDateCell("tomorrow")).toBeNull();
    expect(parseDateCell("")).toBeNull();
    expect(parseDateCell("1 Foo 2027")).toBeNull();
  });
});

describe("parsePredecessorsCell", () => {
  it("reads WBS, type and lag", () => {
    const cell = parsePredecessorsCell("1.2, 3SS; 4FS+2d, 5FF-1d, 6 SF + 4h, 7FS+1w");
    expect(cell).toEqual({
      ok: true,
      links: [
        { ref: "1.2", type: "FS", lagDays: 0, lagHours: null },
        { ref: "3", type: "SS", lagDays: 0, lagHours: null },
        { ref: "4", type: "FS", lagDays: 2, lagHours: null },
        { ref: "5", type: "FF", lagDays: -1, lagHours: null },
        { ref: "6", type: "SF", lagDays: 1, lagHours: 4 },
        { ref: "7", type: "FS", lagDays: 5, lagHours: null },
      ],
    });
  });

  it("keeps half days exact in hours", () => {
    expect(parsePredecessorsCell("2FS+0.5d", 8)).toEqual({
      ok: true,
      links: [{ ref: "2", type: "FS", lagDays: 1, lagHours: 4 }],
    });
  });

  it("clears with an empty cell, refuses repeats and reads elapsed lags (1.36)", () => {
    expect(parsePredecessorsCell("  ")).toEqual({ ok: true, links: [] });
    expect(parsePredecessorsCell("2, 2SS")).toMatchObject({ ok: false, message: expect.stringContaining("twice") });
    expect(parsePredecessorsCell("2FS+3ed")).toEqual({
      ok: true,
      links: [{ ref: "2", type: "FS", lagDays: 2, lagHours: 72, lagUnit: "ed" }],
    });
    expect(parsePredecessorsCell("2SS-12eh")).toEqual({
      ok: true,
      links: [{ ref: "2", type: "SS", lagDays: 0, lagHours: -12, lagUnit: "eh" }],
    });
    expect(parsePredecessorsCell("two words")).toMatchObject({ ok: false });
  });

  it("writes links back the way it reads them", () => {
    const wbs = new Map([
      ["a", "1.2"],
      ["b", "3"],
      ["c", "4"],
      ["d", "5"],
      ["e", "6"],
    ]);
    const text = formatPredecessorsCell(
      [
        { depends_on_task_id: "a", type: null, lag_days: 0 },
        { depends_on_task_id: "b", type: "SS", lag_days: 0 },
        { depends_on_task_id: "c", type: "FS", lag_days: 2 },
        { depends_on_task_id: "d", type: "FF", lag_days: -1 },
        { depends_on_task_id: "e", type: "FS", lag_days: 1, lag_unit: "h", lag_hours: 4 },
        { depends_on_task_id: "gone", type: "FS", lag_days: 0 },
      ],
      (id) => wbs.get(id)
    );
    expect(text).toBe("1.2, 3SS, 4FS+2d, 5FF-1d, 6FS+4h");
    const again = parsePredecessorsCell(text);
    expect(again.ok && again.links.map((l) => l.ref)).toEqual(["1.2", "3", "4", "5", "6"]);
  });
});

describe("parsePasteBlock", () => {
  it("splits rows and tabs and drops Excel's last empty line", () => {
    expect(parsePasteBlock("Excavate\t3d\nFootings\t2d\t\t\t1\r\n")).toEqual([
      ["Excavate", "3d"],
      ["Footings", "2d", "", "", "1"],
    ]);
  });

  it("keeps tabs, new lines and quotes inside quoted cells", () => {
    expect(parsePasteBlock('"Walls, ""north""\tface"\t5\n"Two\nlines"\t1')).toEqual([
      ['Walls, "north"\tface', "5"],
      ["Two\nlines", "1"],
    ]);
  });

  it("takes a stray quote as text", () => {
    expect(parsePasteBlock('6" pipe\t2')).toEqual([['6" pipe', "2"]]);
  });
});

describe("outline moves", () => {
  // 1 A, 1.1 A1, 1.2 A2, 1.3 A3, 2 B
  const order: OutlineNode[] = [
    { id: "A", parentId: null },
    { id: "A1", parentId: "A" },
    { id: "A2", parentId: "A" },
    { id: "A3", parentId: "A" },
    { id: "B", parentId: null },
  ];

  it("indents under the task above at the same level", () => {
    expect(indentParent(order, "A2")).toBe("A1");
    expect(indentParent(order, "B")).toBe("A");
    expect(indentParent(order, "A1")).toBeNull();
    expect(indentParent(order, "A")).toBeNull();
  });

  it("outdents in place: the tasks below it in its group become its subtasks", () => {
    expect(outdentPlan(order, "A2")).toEqual({ parentId: null, adopted: ["A3"] });
    expect(outdentPlan(order, "A3")).toEqual({ parentId: null, adopted: [] });
    expect(outdentPlan(order, "B")).toBeNull();
  });

  it("numbers by position", () => {
    expect([...positionalCodes(order)]).toEqual([
      ["A", "1"],
      ["A1", "1.1"],
      ["A2", "1.2"],
      ["A3", "1.3"],
      ["B", "2"],
    ]);
  });

  it("inserts above a row, or at the end of its group", () => {
    expect(insertNode(order, { id: "N", parentId: "A" }, "A2").map((n) => n.id)).toEqual([
      "A",
      "A1",
      "N",
      "A2",
      "A3",
      "B",
    ]);
    expect(insertNode(order, { id: "N", parentId: "A" }, null).map((n) => n.id)).toEqual([
      "A",
      "A1",
      "A2",
      "A3",
      "N",
      "B",
    ]);
    expect(insertNode(order, { id: "N", parentId: null }, null).map((n) => n.id).at(-1)).toBe("N");
  });

  it("renumbers only the codes that followed the outline", () => {
    const after = insertNode(order, { id: "N", parentId: "A" }, "A2");
    const stored = new Map<string, string | null>([
      ["A", "1"],
      ["A1", "1.1"],
      ["A2", "1.2"],
      ["A3", "X-9"],
      ["B", null],
    ]);
    const codes = renumberedCodes(order, after, stored);
    expect([...codes]).toEqual([
      ["N", "1.2"],
      ["A2", "1.3"],
      ["B", "2"],
    ]);
  });
});
