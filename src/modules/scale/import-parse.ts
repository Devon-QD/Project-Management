import { parseCsvSchedule, parseXlsxSchedule } from "@/modules/schedule/import/csv-schedule";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";

export type ImportKind = "excel" | "csv" | "msp_xml";

export type ParsedTask = {
  title: string;
  start_date: string | null;
  end_date: string | null;
};

export type ParsedImport = { tasks: ParsedTask[]; warnings: string[] };

export const MAX_IMPORT_TASKS = 500;

export function importKindFor(filename: string): ImportKind | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "xlsx") return "excel";
  if (ext === "csv" || ext === "txt") return "csv";
  if (ext === "xml") return "msp_xml";
  return null;
}

const iso = (d: Date) => (Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null);

/** Accepts ISO dates, d/m/yyyy (TT convention) and Excel serial day numbers. */
export function toIsoDate(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const v = String(raw).trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10);
  const dmy = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (dmy) {
    return iso(new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]))));
  }
  if (/^\d+(\.\d+)?$/.test(v)) {
    const serial = Number(v);
    if (serial > 20000 && serial < 80000) {
      return iso(new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86_400_000));
    }
  }
  return iso(new Date(v));
}

function canonicalToParsed(parsed: {
  tasks: { name: string; start: string | null; finish: string | null }[];
  warnings: string[];
  unsupported: { area: string; field: string; count: number }[];
}): ParsedImport {
  return {
    tasks: parsed.tasks.map((t) => ({
      title: t.name,
      start_date: t.start,
      end_date: t.finish,
    })),
    warnings: [
      ...parsed.warnings,
      ...parsed.unsupported.slice(0, 8).map(
        (u) => `Unsupported ${u.area}.${u.field} ×${u.count}`
      ),
    ],
  };
}

export function parseCsv(text: string): ParsedImport {
  return canonicalToParsed(parseCsvSchedule(text));
}

/** Microsoft Project XML — full mapping lives in schedule/import; this is the scale summary. */
export function parseMspXml(text: string): ParsedImport {
  return canonicalToParsed(parseMspProject(text));
}

export function parseXlsx(bytes: Uint8Array): ParsedImport {
  return canonicalToParsed(parseXlsxSchedule(bytes));
}

export function parseImport(kind: ImportKind, bytes: Uint8Array): ParsedImport {
  try {
    if (kind === "excel") return parseXlsx(bytes);
    const text = new TextDecoder().decode(bytes);
    return kind === "msp_xml" ? parseMspXml(text) : parseCsv(text);
  } catch (err) {
    return { tasks: [], warnings: [`Could not read file: ${(err as Error).message}`] };
  }
}
