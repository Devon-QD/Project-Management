import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
  importKindFor,
  parseCsv,
  parseImport,
  parseMspXml,
  toIsoDate,
} from "@/modules/scale/import-parse";

describe("schedule import parsing", () => {
  it("detects kinds from file names", () => {
    expect(importKindFor("plan.XLSX")).toBe("excel");
    expect(importKindFor("plan.csv")).toBe("csv");
    expect(importKindFor("plan.xml")).toBe("msp_xml");
    expect(importKindFor("plan.mpp")).toBeNull();
  });

  it("normalises dates", () => {
    expect(toIsoDate("2026-03-04")).toBe("2026-03-04");
    expect(toIsoDate("4/3/2026")).toBe("2026-03-04");
    expect(toIsoDate(46085)).toBe("2026-03-04");
    expect(toIsoDate("")).toBeNull();
  });

  it("parses CSV with quoted fields", () => {
    const { tasks } = parseCsv(
      'Task Name,Start,Finish\n"Piling, west berth",2026-01-05,2026-01-20\nDeck pour,,\n'
    );
    expect(tasks).toEqual([
      { title: "Piling, west berth", start_date: "2026-01-05", end_date: "2026-01-20" },
      { title: "Deck pour", start_date: null, end_date: null },
    ]);
  });

  it("parses MS Project XML including summary tasks", () => {
    const xml = `<Project><Tasks>
      <Task><UID>1</UID><Name>Project</Name><OutlineLevel>1</OutlineLevel><Summary>1</Summary></Task>
      <Task><UID>2</UID><Name>Mobilise &amp; set up</Name><OutlineLevel>2</OutlineLevel><Summary>0</Summary><Start>2026-02-01T08:00:00</Start><Finish>2026-02-03T17:00:00</Finish></Task>
    </Tasks></Project>`;
    expect(parseMspXml(xml).tasks).toEqual([
      { title: "Project", start_date: null, end_date: null },
      { title: "Mobilise & set up", start_date: "2026-02-01", end_date: "2026-02-03" },
    ]);
  });

  it("parses the first sheet of an xlsx workbook", () => {
    const xlsx = zipSync({
      "xl/sharedStrings.xml": strToU8(
        '<sst><si><t>Title</t></si><si><t>Start</t></si><si><t>Fender install</t></si></sst>'
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
          '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>46085</v></c></row></sheetData></worksheet>'
      ),
    });
    expect(parseImport("excel", xlsx).tasks).toEqual([
      { title: "Fender install", start_date: "2026-03-04", end_date: null },
    ]);
  });
});
