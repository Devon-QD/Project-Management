import { describe, expect, it } from "vitest";

import {
  parseCsvSchedule,
  parsePredecessorTokens,
} from "@/modules/schedule/import/csv-schedule";

describe("CSV schedule columns", () => {
  it("parses WBS, parent, 3FS+2d, %, resource, constraint", () => {
    const csv = [
      "ID,Name,WBS,Parent,Start,Finish,%,Predecessors,Resource,Constraint,Constraint Date",
      "1,Civil,1,,2026-02-02,2026-02-20,40,,,",
      "2,Mobilise,1.1,1,2026-02-02,2026-02-06,100,,Site engineer,",
      "3,Piling,1.2,1,2026-02-09,2026-02-20,25,2FS+2d,Site engineer,SNET,2026-02-09",
    ].join("\n");
    const parsed = parseCsvSchedule(csv);
    expect(parsed.tasks.map((t) => t.name)).toEqual([
      "Civil",
      "Mobilise",
      "Piling",
    ]);
    const pile = parsed.tasks.find((t) => t.name === "Piling")!;
    const mob = parsed.tasks.find((t) => t.name === "Mobilise")!;
    expect(pile.wbs).toBe("1.2");
    expect(pile.percent).toBe(25);
    expect(pile.constraintType).toBe(4);
    expect(pile.constraintDate).toBe("2026-02-09");
    expect(pile.predecessors).toEqual([
      { uid: mob.uid, type: "FS", lagDays: 2 },
    ]);
    expect(parsed.resources.map((r) => r.name)).toEqual(["Site engineer"]);
    expect(parsed.unsupported.some((u) => u.field === "Calendars")).toBe(true);
    expect(parsed.unsupported.some((u) => u.field === "Baselines")).toBe(true);
  });

  it("lists missing optional columns as unsupported", () => {
    const parsed = parseCsvSchedule(
      "Name,Start,Finish\nPiling,2026-01-05,2026-01-20\n"
    );
    const fields = parsed.unsupported.map((u) => u.field);
    expect(fields).toEqual(
      expect.arrayContaining([
        "WBS / hierarchy",
        "Predecessors",
        "Percent complete",
        "Resource",
        "Constraint",
      ])
    );
    expect(parsed.tasks[0]?.name).toBe("Piling");
  });

  it("remaps contractor headers that do not match aliases", () => {
    const csv = [
      "Foo,Bar,Activity Name,Kickoff,Wrap",
      "x,y,Piling,2026-01-05,2026-01-20",
    ].join("\n");
    const auto = parseCsvSchedule(csv);
    expect(auto.tasks[0]?.name).not.toBe("Piling");
    const remapped = parseCsvSchedule(csv, {
      title: "Activity Name",
      start: "Kickoff",
      finish: "Wrap",
    });
    expect(remapped.tasks[0]?.name).toBe("Piling");
    expect(remapped.tasks[0]?.start).toBe("2026-01-05");
    expect(remapped.tasks[0]?.finish).toBe("2026-01-20");
    expect(remapped.csvHeaders).toEqual([
      "Foo",
      "Bar",
      "Activity Name",
      "Kickoff",
      "Wrap",
    ]);
  });

  it("parses predecessor tokens", () => {
    expect(parsePredecessorTokens("3FS+2d")).toEqual([
      { ref: "3", type: "FS", lagDays: 2 },
    ]);
    expect(parsePredecessorTokens("3FS-1d,4SS")).toEqual([
      { ref: "3", type: "FS", lagDays: -1 },
      { ref: "4", type: "SS", lagDays: 0 },
    ]);
  });
});
