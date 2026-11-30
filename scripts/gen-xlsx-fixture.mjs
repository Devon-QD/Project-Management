// Regenerates fixtures/schedule/csv/programme-two-sheets.xlsx (cover sheet + programme).
import fs from "node:fs";
import { strToU8, zipSync } from "fflate";
const sheet = (rows) =>
  `<worksheet><sheetData>${rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${String.fromCharCode(65 + ci)}${ri + 1}`;
    return typeof v === "number" ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  }).join("")}</row>`).join("")}</sheetData></worksheet>`;
const serial = (iso) => Math.round((Date.parse(iso + "T00:00:00Z") - Date.UTC(1899, 11, 30)) / 86400000);
const files = {
  "xl/workbook.xml": strToU8(`<workbook xmlns:r="r"><sheets><sheet name="Cover" sheetId="1" r:id="rId1"/><sheet name="Programme" sheetId="2" r:id="rId2"/><sheet name="Old rev" sheetId="3" r:id="rId3" state="hidden"/></sheets></workbook>`),
  "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="ws"/><Relationship Id="rId2" Target="worksheets/sheet2.xml" Type="ws"/><Relationship Id="rId3" Target="worksheets/sheet3.xml" Type="ws"/></Relationships>`),
  "xl/worksheets/sheet1.xml": strToU8(sheet([["Chaguaramas warehouse — construction programme"], ["Revision C"]])),
  "xl/worksheets/sheet2.xml": strToU8(sheet([
    ["ID", "Task Name", "Start", "Finish", "Predecessors"],
    [1, "Mobilise", serial("2026-03-02"), serial("2026-03-06"), ""],
    [2, "Piling", serial("2026-03-09"), serial("2026-03-27"), "1"],
    [3, "Pile caps", serial("2026-03-23"), serial("2026-04-03"), "2SS+2w"],
    [4, "Ground beams", serial("2026-04-06"), serial("2026-04-17"), "3"],
  ])),
  "xl/worksheets/sheet3.xml": strToU8(sheet([["ID", "Task Name"], [1, "Superseded"]])),
};
fs.writeFileSync("fixtures/schedule/csv/programme-two-sheets.xlsx", zipSync(files));
console.log("wrote fixtures/schedule/csv/programme-two-sheets.xlsx");
