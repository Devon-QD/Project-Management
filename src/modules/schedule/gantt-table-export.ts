/**
 * Export the Gantt table as CSV or Excel (1.39), as Microsoft Project's
 * copy of a table to Excel: the lines the Gantt shows now (its filter,
 * sort, Group by and collapsed outline), the table's columns in their order,
 * then its field columns. Numbers and costs go out as numbers, so Excel can
 * add them up. Pure: the Gantt builds the lines; this writes the table.
 */
import { fieldTypeOf, type CustomFieldDef } from "@/lib/formula/fields";
import { isWireError, type WireValue } from "@/lib/formula/indicators";
import { usageCsv, usageXlsx, type UsageTable } from "@/modules/schedule/usage-export";
import { GANTT_COLUMN_LABEL, type GanttColumn } from "@/modules/schedule/view-settings";

export type ExportCell = string | number | null;

export type GanttExportLine =
  | {
      kind: "group";
      label: string;
      /** Tasks in the group, shown after its name. */
      count?: number;
      /** A Group by header's totals, by field key. */
      fields?: Record<string, ExportCell>;
    }
  | {
      kind: "task";
      wbs: string;
      depth: number;
      name: string;
      columns: Partial<Record<GanttColumn, ExportCell>>;
      fields: Record<string, ExportCell>;
    };

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * A field value for a spreadsheet: numbers and costs as numbers, dates as
 * YYYY-MM-DD, flags as Yes/No, #ERROR as text, nothing as an empty cell.
 */
export function fieldExportValue(def: Pick<CustomFieldDef, "field_type">, v: WireValue | undefined): ExportCell {
  if (v === undefined || v === null || v === "") return null;
  if (isWireError(v)) return "#ERROR";
  const type = fieldTypeOf(def);
  if (type === "number" || type === "cost") {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? r2(n) : String(v);
  }
  if (type === "flag") return v === true || v === 1 || v === "1" || v === "Yes" ? "Yes" : "No";
  if (type === "date") return String(v).slice(0, 10);
  return String(v);
}

/** Task, WBS, the table's columns in order, then its field columns. */
export function ganttExportTable(input: {
  columns: readonly GanttColumn[];
  fields: readonly { key: string; label: string }[];
  lines: readonly GanttExportLine[];
}): UsageTable {
  const header = [
    "Task",
    "WBS",
    ...input.columns.map((c) => GANTT_COLUMN_LABEL[c]),
    ...input.fields.map((f) => f.label),
  ];
  const rows = input.lines.map((line): ExportCell[] => {
    if (line.kind === "group") {
      return [
        line.count != null ? `${line.label} (${line.count})` : line.label,
        "",
        ...input.columns.map(() => null),
        ...input.fields.map((f) => line.fields?.[f.key] ?? null),
      ];
    }
    return [
      `${"  ".repeat(Math.max(0, line.depth))}${line.name}`,
      line.wbs,
      ...input.columns.map((c) => line.columns[c] ?? null),
      ...input.fields.map((f) => line.fields[f.key] ?? null),
    ];
  });
  return { header, rows };
}

/** "Orion – Critical tasks – 2026-12-06", safe as a file name. */
export function ganttExportName(parts: readonly (string | null | undefined)[], today: string): string {
  const name = [...parts.filter((p): p is string => Boolean(p && p.trim())), today]
    .join(" – ")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return name.slice(0, 120) || `Gantt – ${today}`;
}

export type GanttExportFile = { name: string; type: string; data: string | Uint8Array };

/** The file to save: CSV (with a byte-order mark for Excel) or a one-sheet .xlsx. */
export function ganttExportFile(table: UsageTable, format: "csv" | "xlsx", baseName: string, sheetName = "Gantt"): GanttExportFile {
  if (format === "csv") return { name: `${baseName}.csv`, type: "text/csv;charset=utf-8", data: usageCsv(table) };
  return {
    name: `${baseName}.xlsx`,
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    data: usageXlsx(table, sheetName),
  };
}
