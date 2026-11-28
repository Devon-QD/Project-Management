import { describe, expect, it } from "vitest";

import { parseP6Xer, sampleP6Xer } from "@/modules/schedule/import/p6-xer";
import { parseP6Xml } from "@/modules/schedule/import/p6-xml";
import { detectImportFormat } from "@/modules/schedule/import/detect";

describe("P6 XER", () => {
  it("parses WBS, activities, FS lag, calendar name, resource", () => {
    const parsed = parseP6Xer(sampleP6Xer("XQA"));
    const names = parsed.tasks.map((t) => t.name);
    expect(names).toContain("XQA Civil");
    expect(names).toContain("XQA Mobilise");
    expect(names).toContain("XQA Piling");
    const mob = parsed.tasks.find((t) => t.name === "XQA Mobilise")!;
    const pile = parsed.tasks.find((t) => t.name === "XQA Piling")!;
    expect(mob.percent).toBe(100);
    expect(pile.constraintType).toBe(4);
    expect(pile.predecessors[0]).toMatchObject({ uid: mob.uid, type: "FS", lagDays: 2 });
    expect(parsed.resources.map((r) => r.name)).toEqual(["Site engineer"]);
    expect(parsed.calendars[0]?.name).toBe("Standard");
    expect(parsed.unsupported.some((u) => u.field === "clndr_data")).toBe(true);
    expect(parsed.unsupported.some((u) => /remaining quirks/i.test(u.field))).toBe(true);
  });

  it("detects .xer", () => {
    const res = detectImportFormat("plan.xer", new TextEncoder().encode(sampleP6Xer()));
    expect(res).toEqual({ ok: true, format: "p6_xer" });
  });
});

describe("P6 XML", () => {
  it("parses Activity + Relationship", () => {
    const xml = `<?xml version="1.0"?>
<APIBusinessObjects>
  <Project>
    <Name>P6XML</Name>
    <Activity>
      <ObjectId>101</ObjectId><Id>A1010</Id><Name>Mobilise</Name>
      <StartDate>2026-02-02T08:00:00</StartDate>
      <FinishDate>2026-02-06T17:00:00</FinishDate>
      <PercentComplete>100</PercentComplete>
    </Activity>
    <Activity>
      <ObjectId>102</ObjectId><Id>A1020</Id><Name>Piling</Name>
      <StartDate>2026-02-09T08:00:00</StartDate>
      <FinishDate>2026-02-20T17:00:00</FinishDate>
      <PhysicalPercentComplete>25</PhysicalPercentComplete>
    </Activity>
    <Relationship>
      <PredecessorActivityObjectId>101</PredecessorActivityObjectId>
      <SuccessorActivityObjectId>102</SuccessorActivityObjectId>
      <Type>FS</Type>
      <Lag>0</Lag>
    </Relationship>
  </Project>
</APIBusinessObjects>`;
    const parsed = parseP6Xml(xml);
    expect(parsed.tasks.map((t) => t.name)).toEqual(["Mobilise", "Piling"]);
    expect(parsed.tasks[1]?.predecessors[0]?.uid).toBe(parsed.tasks[0]?.uid);
    expect(parsed.format).toBe("p6_xml");
  });
});
