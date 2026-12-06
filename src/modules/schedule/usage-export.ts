/**
 * Export the usage grid as CSV or Excel (.xlsx). Pure: builds the file in
 * memory, so the browser can save it without a server round trip.
 */
import { strToU8, zipSync } from "fflate";

import type { UsageCells, UsageColumn, UsageRow } from "@/modules/schedule/usage-model";

export type UsageTable = { header: string[]; rows: (string | number | null)[][] };

const KIND: Record<UsageRow["kind"], string> = {
  task: "Task",
  assignment: "Assignment",
  resource: "Resource",
  overtime: "Overtime",
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** One line per row: name, kind, work, cost, then hours per column. */
export function usageTable(input: {
  rows: readonly UsageRow[];
  columns: readonly UsageColumn[];
  cells: UsageCells;
  /** For assignment rows in task mode: the task; in resource mode: the resource. */
  parentLabel?: (row: UsageRow) => string | null;
}): UsageTable {
  const header = ["Name", "Type", "Under", "Work (h)", "Cost", ...input.columns.map((c) => c.title)];
  const rows = input.rows.map((row) => {
    const t = input.cells.totals(row);
    return [
      `${"  ".repeat(row.depth)}${row.label}`,
      KIND[row.kind],
      input.parentLabel?.(row) ?? "",
      r2(t.hours),
      r2(t.cost),
      ...input.columns.map((c) => {
        const h = input.cells.cell(row, c.key).hours;
        return h > 1e-9 ? r2(h) : null;
      }),
    ];
  });
  return { header, rows };
}

/** Text that only looks like a number ("-2", "+1.5", "12%"): left as it is. */
const PLAIN_NUMBER = /^[-+]?\d[\d,]*(\.\d+)?%?$/;

/**
 * One CSV cell. Text Excel would run as a formula (starting =, +, -, @, a
 * tab or a carriage return) gets a leading apostrophe, which Excel shows as
 * text: quoting alone does not stop it (1.39).
 */
export function csvField(v: string | number | null): string {
  if (v == null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV with a byte-order mark so Excel reads the accents. */
export function usageCsv(table: UsageTable): string {
  const lines = [table.header, ...table.rows].map((r) => r.map(csvField).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

const xmlEsc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colName(i: number): string {
  let n = i + 1;
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** A one-sheet .xlsx (inline strings, numbers as numbers, header row frozen). */
export function usageXlsx(table: UsageTable, sheetName = "Usage"): Uint8Array {
  const cell = (v: string | number | null, r: number, c: number) => {
    const ref = `${colName(c)}${r + 1}`;
    if (v == null || v === "") return "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(String(v))}</t></is></c>`;
  };
  const all = [table.header, ...table.rows];
  const sheetRows = all
    .map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join("")}</row>`)
    .join("");
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="40" customWidth="1"/></cols><sheetData>${sheetRows}</sheetData></worksheet>`;
  const name = xmlEsc(sheetName.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Usage");
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  };
  return zipSync(files, { level: 6 });
}
