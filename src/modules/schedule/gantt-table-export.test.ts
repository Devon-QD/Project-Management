import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";

import { BUILTIN_DEFS } from "@/modules/schedule/builtin-fields";
import {
  fieldExportValue,
  ganttExportFile,
  ganttExportName,
  ganttExportTable,
} from "@/modules/schedule/gantt-table-export";
import {
  activeReportOf,
  REPORT_PRESETS,
  reportPreset,
  reportViewSettings,
  schedulePrintHref,
} from "@/modules/schedule/report-presets";
import { csvField } from "@/modules/schedule/usage-export";
import {
  defaultViewSettings,
  parseViewSettings,
  sameViewSettings,
  viewFieldKeys,
} from "@/modules/schedule/view-settings";

const def = (key: string) => BUILTIN_DEFS.find((d) => d.key === key)!;

describe("standard reports (1.39)", () => {
  it("reads only fields the Gantt knows, and survives a save", () => {
    const known = new Set(BUILTIN_DEFS.map((d) => d.key));
    for (const r of REPORT_PRESETS) {
      const s = reportViewSettings(r);
      for (const k of viewFieldKeys(s)) expect(known.has(k), `${r.id}: ${k}`).toBe(true);
      // A saved or printed report reads back the same.
      expect(sameViewSettings(parseViewSettings(JSON.parse(JSON.stringify(s))), s), r.id).toBe(true);
    }
    expect(new Set(REPORT_PRESETS.map((r) => r.id)).size).toBe(REPORT_PRESETS.length);
  });

  it("keeps the zoom and window of the view on screen, and replaces its filter and columns", () => {
    const now = { ...defaultViewSettings(), zoom: "month" as const, fields: ["@cost"], filter: "overdue" as const };
    const s = reportViewSettings(reportPreset("critical")!, now);
    expect(s.zoom).toBe("month");
    expect(s.filter).toBeNull();
    expect(s.fields).toEqual(["@total_slack", "@free_slack", "@predecessors", "@successors", "@resource_names"]);
    expect(s.filters).toEqual([{ key: "@critical", op: "eq", value: "Yes" }]);
    expect(s.sort).toEqual({ key: "@total_slack", dir: "asc" });
    // The preset itself is not changed by the Gantt changing the view.
    s.fields.push("@work");
    expect(reportPreset("critical")!.settings.fields).not.toContain("@work");
  });

  it("knows which report is on screen, and prints it under its name", () => {
    const s = reportViewSettings(reportPreset("resources")!, { ...defaultViewSettings(), zoom: "week" });
    expect(activeReportOf(s)?.id).toBe("resources");
    expect(activeReportOf({ ...s, fields: ["@work"] })).toBeNull();
    expect(activeReportOf(defaultViewSettings())).toBeNull();
    const href = schedulePrintHref("p1", "report:resources", s);
    expect(href).toMatch(/^\/projects\/p1\/schedule\/print\?view=report%3Aresources&s=/);
    expect(schedulePrintHref("p1", "v1", s)).toBe("/projects/p1/schedule/print?view=v1");
  });
});

describe("Export table (1.39)", () => {
  it("writes the table's columns in order, then its fields, with group totals", () => {
    const table = ganttExportTable({
      columns: ["status", "start", "finish", "duration"],
      fields: [
        { key: "@cost", label: "Cost" },
        { key: "@critical", label: "Critical" },
      ],
      lines: [
        { kind: "group", label: "Crew A", count: 2, fields: { "@cost": 1500, "@critical": null } },
        {
          kind: "task",
          wbs: "1",
          depth: 0,
          name: "Excavate",
          columns: { status: "In progress", start: "2027-03-01", finish: "2027-03-05", duration: "5d" },
          fields: { "@cost": 1000, "@critical": "Yes" },
        },
        {
          kind: "task",
          wbs: "1.1",
          depth: 1,
          name: "Pour blinding",
          columns: { status: "To do", start: "2027-03-08", finish: "2027-03-08" },
          fields: { "@cost": 500 },
        },
      ],
    });
    expect(table.header).toEqual(["Task", "WBS", "Status", "Start", "Finish", "Duration", "Cost", "Critical"]);
    expect(table.rows).toEqual([
      ["Crew A (2)", "", null, null, null, null, 1500, null],
      ["Excavate", "1", "In progress", "2027-03-01", "2027-03-05", "5d", 1000, "Yes"],
      ["  Pour blinding", "1.1", "To do", "2027-03-08", "2027-03-08", null, 500, null],
    ]);
  });

  it("sends numbers and costs as numbers, dates as days, flags as Yes/No", () => {
    expect(fieldExportValue(def("@cost"), 1234.567)).toBe(1234.57);
    expect(fieldExportValue(def("@total_slack"), "3")).toBe(3);
    expect(fieldExportValue(def("@baseline_finish"), "2027-03-05T00:00:00Z")).toBe("2027-03-05");
    expect(fieldExportValue(def("@critical"), true)).toBe("Yes");
    expect(fieldExportValue(def("@critical"), false)).toBe("No");
    expect(fieldExportValue(def("@resource_names"), "Crew A, Crane")).toBe("Crew A, Crane");
    expect(fieldExportValue(def("@cost"), { e: "#DIV/0" })).toBe("#ERROR");
    expect(fieldExportValue(def("@cost"), null)).toBeNull();
    expect(fieldExportValue(def("@cost"), undefined)).toBeNull();
  });

  it("writes CSV that Excel opens as text, and an .xlsx with numbers as numbers", () => {
    const table = ganttExportTable({
      columns: ["status"],
      fields: [{ key: "@cost", label: "Cost" }],
      lines: [
        { kind: "task", wbs: "1", depth: 0, name: "=HYPERLINK(\"http://x\")", columns: { status: "To do" }, fields: { "@cost": -250 } },
        { kind: "task", wbs: "2", depth: 0, name: "Lift, set out", columns: { status: "Done" }, fields: { "@cost": 10 } },
      ],
    });
    const csv = ganttExportFile(table, "csv", "Gantt – 2027-03-01");
    expect(csv.name).toBe("Gantt – 2027-03-01.csv");
    const text = String(csv.data);
    expect(text.startsWith("﻿Task,WBS,Status,Cost\r\n")).toBe(true);
    expect(text).toContain(`"'=HYPERLINK(""http://x"")",1,To do,-250\r\n`);
    expect(text).toContain(`"Lift, set out",2,Done,10\r\n`);

    const xlsx = ganttExportFile(table, "xlsx", "Gantt", "Critical tasks");
    expect(xlsx.name).toBe("Gantt.xlsx");
    const files = unzipSync(xlsx.data as Uint8Array);
    const sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
    expect(sheet).toContain('<c r="D2"><v>-250</v></c>');
    expect(strFromU8(files["xl/workbook.xml"]!)).toContain('name="Critical tasks"');
  });

  it("names the file after the view, safely", () => {
    expect(ganttExportName(["Gantt", "Critical tasks"], "2027-03-01")).toBe("Gantt – Critical tasks – 2027-03-01");
    expect(ganttExportName(["Gantt", null], "2027-03-01")).toBe("Gantt – 2027-03-01");
    expect(ganttExportName(["Gantt", 'a/b:c*"d'], "2027-03-01")).toBe("Gantt – a b c d – 2027-03-01");
  });
});

describe("CSV cells (1.39)", () => {
  it("stops text running as an Excel formula, and leaves numbers alone", () => {
    expect(csvField("=1+1")).toBe("'=1+1");
    expect(csvField("+SUM(A1)")).toBe("'+SUM(A1)");
    expect(csvField("@cmd")).toBe("'@cmd");
    expect(csvField("-2+3")).toBe("'-2+3");
    expect(csvField("-2")).toBe("-2");
    expect(csvField("+1.5")).toBe("+1.5");
    expect(csvField("-1,250.00")).toBe('"-1,250.00"');
    expect(csvField(-3)).toBe("-3");
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField(null)).toBe("");
  });
});
