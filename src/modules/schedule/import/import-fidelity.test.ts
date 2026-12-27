import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
  detectDateOrder,
  parseCsvSchedule,
  parsePredecessorTokens,
  parseXlsxSchedule,
} from "@/modules/schedule/import/csv-schedule";
import { lagFromMspdi, lagFromText } from "@/modules/schedule/import/lag";

const byName = <T extends { name: string }>(tasks: T[], n: string) =>
  tasks.find((t) => t.name === n)!;

describe("CSV dates", () => {
  it("detects US month/day files instead of rolling 03/15 into 2027", () => {
    const p = parseCsvSchedule(
      "ID,Name,Start,Finish\n1,Dig,03/15/2026,03/20/2026\n2,Pour,04/02/2026,04/05/2026\n"
    );
    expect(byName(p.tasks, "Dig")).toMatchObject({ start: "2026-03-15", finish: "2026-03-20" });
    expect(byName(p.tasks, "Pour")).toMatchObject({ start: "2026-04-02", finish: "2026-04-05" });
    expect(p.csvRemap?.dateOrder).toBe("mdy");
  });

  it("keeps day/month for T&T files and flags ambiguous ones", () => {
    const tt = parseCsvSchedule("Name,Start,Finish\nA,15/03/2026,20/03/2026\nB,04/02/2026,05/02/2026\n");
    expect(byName(tt.tasks, "B").start).toBe("2026-02-04");
    expect(tt.csvDateOrderAmbiguous).toBe(false);

    const amb = parseCsvSchedule("Name,Start,Finish\nA,04/02/2026,05/02/2026\n");
    expect(amb.csvDateOrderAmbiguous).toBe(true);
    expect(amb.warnings.join(" ")).toMatch(/could be 4 Feb or 2 Apr/);
    const us = parseCsvSchedule("Name,Start,Finish\nA,04/02/2026,05/02/2026\n", {
      dateOrder: "mdy",
    });
    expect(us.tasks[0]!.start).toBe("2026-04-02");
  });

  it("never invents a date from an impossible one", () => {
    const p = parseCsvSchedule("Name,Start,Finish\nA,31/02/2026,2026-13-01\n", {
      dateOrder: "dmy",
    });
    expect(p.tasks[0]!.start).toBeNull();
    expect(p.tasks[0]!.finish).toBeNull();
    expect(p.unsupported.some((u) => u.field === "Invalid date (left blank)")).toBe(true);
  });

  it("reads MS Project / Excel text forms", () => {
    const p = parseCsvSchedule(
      'Name,Start,Finish\nA,Mon 3/16/26,"Mar 20, 2026"\nB,15-Mar-26,2026-03-20 17:00\n',
      { dateOrder: "mdy" }
    );
    expect(byName(p.tasks, "A")).toMatchObject({ start: "2026-03-16", finish: "2026-03-20" });
    expect(byName(p.tasks, "B")).toMatchObject({ start: "2026-03-15", finish: "2026-03-20" });
  });

  it("detectDateOrder reports conflicts", () => {
    expect(detectDateOrder(["13/01/2026", "01/13/2026"]).conflicting).toBe(true);
  });
});

describe("lags", () => {
  it("reads units and never creates phantom links", () => {
    const toks = parsePredecessorTokens("5FS+2w; 6SS+50%; 7FF+3 days; 8FS-1ed, 9, 1.2.3SS+4h");
    expect(toks.map((t) => t.ref)).toEqual(["5", "6", "7", "8", "9", "1.2.3"]);
    expect(toks[0]).toMatchObject({ type: "FS", lagDays: 10 });
    expect(toks[1]).toMatchObject({ type: "SS", lagPercent: 50 });
    expect(toks[2]).toMatchObject({ type: "FF", lagDays: 3 });
    expect(toks[3]).toMatchObject({ type: "FS", lagDays: -1, lagApprox: true });
    expect(toks[4]).toMatchObject({ type: "FS", lagDays: 0 });
    expect(toks[5]).toMatchObject({ type: "SS", lagDays: 1, lagApprox: true });
  });

  it("resolves percent lags against the predecessor's duration", () => {
    const p = parseCsvSchedule(
      "ID,Name,Start,Finish,Predecessors\n1,Dig,2026-03-02,2026-03-13,\n2,Pour,2026-03-09,2026-03-20,1SS+50%\n"
    );
    const pour = byName(p.tasks, "Pour");
    expect(pour.predecessors).toEqual([{ uid: 1, type: "SS", lagDays: 5, lagApprox: true }]);
    expect(p.unsupported.some((u) => u.field.startsWith("Lag converted"))).toBe(true);
  });

  it("lagFromText handles hours/months/unknown units", () => {
    expect(lagFromText("+", "16", "h").days).toBe(2);
    expect(lagFromText("+", "1", "mo").days).toBe(20);
    expect(lagFromText("+", "2", "fortnights")).toMatchObject({ days: 2, unknownUnit: "fortnights" });
  });

  it("MSPDI elapsed lag uses 24h days (2ed is ~1 working day, not 6)", () => {
    const tenths = 2 * 1440 * 10;
    expect(lagFromMspdi(tenths, 8, 480).days).toBe(1);
    expect(lagFromMspdi(2 * 480 * 10, 7, 480)).toEqual({ days: 2, approx: false });
    expect(lagFromMspdi(500, 19, 480)).toMatchObject({ percent: 500 });
  });
});

function xlsx(sheets: { name: string; rows: string[][]; hidden?: boolean }[], date1904 = false) {
  const files: Record<string, Uint8Array> = {};
  const rels: string[] = [];
  const tags: string[] = [];
  sheets.forEach((sh, i) => {
    const n = i + 1;
    rels.push(`<Relationship Id="rId${n}" Target="worksheets/sheet${n}.xml" Type="ws"/>`);
    tags.push(
      `<sheet name="${sh.name}" sheetId="${n}" r:id="rId${n}"${sh.hidden ? ' state="hidden"' : ""}/>`
    );
    const rowsXml = sh.rows
      .map(
        (r, ri) =>
          `<row r="${ri + 1}">${r
            .map((v, ci) => {
              const ref = `${String.fromCharCode(65 + ci)}${ri + 1}`;
              return /^\d+$/.test(v)
                ? `<c r="${ref}"><v>${v}</v></c>`
                : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
            })
            .join("")}</row>`
      )
      .join("");
    files[`xl/worksheets/sheet${n}.xml`] = strToU8(`<worksheet><sheetData>${rowsXml}</sheetData></worksheet>`);
  });
  files["xl/workbook.xml"] = strToU8(
    `<workbook xmlns:r="r">${date1904 ? '<workbookPr date1904="1"/>' : ""}<sheets>${tags.join("")}</sheets></workbook>`
  );
  files["xl/_rels/workbook.xml.rels"] = strToU8(`<Relationships>${rels.join("")}</Relationships>`);
  return zipSync(files);
}

describe("Excel", () => {
  const cover = { name: "Cover", rows: [["Project programme"], ["Rev C"]] };
  const plan = { name: "Programme", rows: [["Name", "Start", "Finish"], ["Dig", "46097", "46101"]] };

  it("skips a cover sheet and lists sheets for the picker", () => {
    const p = parseXlsxSchedule(xlsx([cover, plan]));
    expect(p.csvSheets).toEqual(["Cover", "Programme"]);
    expect(p.csvRemap?.sheet).toBe("Programme");
    expect(p.tasks[0]).toMatchObject({ name: "Dig", start: "2026-03-16", finish: "2026-03-20" });
  });

  it("honours a picked sheet and hides hidden ones", () => {
    const other = { name: "Old", rows: [["Name", "Start"], ["Legacy", "46000"]] };
    const p = parseXlsxSchedule(xlsx([plan, other, { ...cover, hidden: true }]), { sheet: "Old" });
    expect(p.csvSheets).toEqual(["Programme", "Old"]);
    expect(p.tasks[0]!.name).toBe("Legacy");
  });

  it("reads 1904 date-system workbooks (old Mac Excel)", () => {
    const p = parseXlsxSchedule(
      xlsx([{ name: "S", rows: [["Name", "Start"], ["Dig", String(46097 - 1462)]] }], true)
    );
    expect(p.tasks[0]!.start).toBe("2026-03-16");
  });
});

describe("what will look different", () => {
  it("puts Gantt-affecting rows first and folds unused source data away", async () => {
    const { describeDifferences } = await import("@/modules/schedule/import/differences");
    const items = describeDifferences({
      unsupported: [
        { area: "task", field: "ActualCost", count: 40, sample: null },
        { area: "task", field: "Recurring tasks without occurrences (imported as one task)", count: 2, sample: "Site meeting" },
        { area: "task", field: "Lag converted to whole working days", count: 3, sample: null },
        { area: "task", field: "Calendars", count: 1, sample: "column not in file" },
        { area: "task", field: "Text1", count: 9, sample: "A" },
      ],
    });
    expect(items.map((i) => [i.impact, i.title])).toEqual([
      ["visible", "Some link lags were converted"],
      ["visible", "Recurring tasks without occurrences"],
      ["kept", "Custom fields"],
      ["kept", "Optional columns missing"],
      ["ignored", "Data EdgeProjects does not use"],
    ]);
  });
});

describe("import change summary", () => {
  it("reports added, moved, removed, progress and the finish shift", async () => {
    const { summarizeImportChange } = await import("@/modules/schedule/import/change-summary");
    const t = (id: string, title: string, s: string, f: string, progress = 0) => ({
      id, title, start_date: s, end_date: f, progress, wbs_code: null,
    });
    const before = [t("a", "Dig", "2026-03-02", "2026-03-06"), t("b", "Pour", "2026-03-09", "2026-03-13"), t("c", "Old", "2026-03-02", "2026-03-03")];
    const after = [t("a", "Dig", "2026-03-02", "2026-03-06", 50), t("x", "Pour", "2026-03-16", "2026-03-20"), t("d", "Cure", "2026-03-23", "2026-03-27")];
    const s = summarizeImportChange(before, after);
    expect(s).toMatchObject({ added: 1, removed: 1, moved: 1, progressChanged: 1, projectFinishShiftDays: 14 });
    expect(s.movedTasks[0]).toMatchObject({ name: "Pour", finishShiftDays: 7 });
  });
});
