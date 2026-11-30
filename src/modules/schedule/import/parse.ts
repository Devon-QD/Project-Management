import {
  parseCsvSchedule,
  parseXlsxSchedule,
} from "@/modules/schedule/import/csv-schedule";
import { detectImportFormat } from "@/modules/schedule/import/detect";
import { restoreGanttProjectLinks } from "@/modules/schedule/import/ganttproject-links";
import { convertMppBytes } from "@/modules/schedule/import/mpp-sidecar";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { parseP6Xer } from "@/modules/schedule/import/p6-xer";
import { parseP6Xml } from "@/modules/schedule/import/p6-xml";
import type {
  CanonicalSchedule,
  CsvRemap,
  ImportFormat,
  MpxjConvertFormat,
} from "@/modules/schedule/import/types";
import { isMpxjConvertFormat, MPXJ_CONVERT_EXT } from "@/modules/schedule/import/types";

export type ParseScheduleResult =
  | { ok: true; format: ImportFormat; parsed: CanonicalSchedule }
  | { ok: false; error: string };

function decode(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes);
}

const EXT_FOR_FORMAT: Record<MpxjConvertFormat, string> = {
  mpp: "mpp",
  mpt: "mpt",
  mpx: "mpx",
  asta: "pp",
  phoenix: "ppx",
  ganttproject: "gan",
  planner: "planner",
};

function parseViaMpxj(
  format: MpxjConvertFormat,
  filename: string,
  bytes: Uint8Array
): ParseScheduleResult {
  const extFromName = filename.toLowerCase().split(".").pop() ?? "";
  const ext =
    MPXJ_CONVERT_EXT[extFromName] === format
      ? extFromName
      : EXT_FOR_FORMAT[format];
  const converted = convertMppBytes(bytes, ext);
  if (!converted.ok) return converted;
  let parsed = parseMspProject(converted.xml);
  if (format === "ganttproject") {
    const restored = restoreGanttProjectLinks(parsed, decode(bytes));
    if (restored) {
      parsed.warnings.push(
        `Restored ${restored} GanttProject link(s) the converter skipped on nested tasks.`
      );
    }
  }
  parsed = {
    ...parsed,
    format,
    recomputed: [
      {
        field: format === "mpp" ? "native_mpp" : `mpxj_${format}`,
        reason: `Converted from ${format} via Java MPXJ sidecar to MSPDI XML, then this wizard.`,
      },
      ...parsed.recomputed,
    ],
  };
  return { ok: true, format, parsed };
}

export function parseSchedule(
  filename: string,
  bytes: Uint8Array,
  opts?: { csvRemap?: CsvRemap }
): ParseScheduleResult {
  const detected = detectImportFormat(filename, bytes);
  if (!detected.ok) return detected;
  try {
    let parsed: CanonicalSchedule;
    if (isMpxjConvertFormat(detected.format)) {
      const via = parseViaMpxj(detected.format, filename, bytes);
      if (!via.ok) return via;
      parsed = via.parsed;
    } else {
      switch (detected.format) {
        case "msp_xml":
          parsed = parseMspProject(decode(bytes));
          break;
        case "csv":
          parsed = parseCsvSchedule(decode(bytes), opts?.csvRemap);
          break;
        case "excel":
          parsed = parseXlsxSchedule(bytes, opts?.csvRemap);
          break;
        case "p6_xer":
          parsed = parseP6Xer(decode(bytes));
          break;
        case "p6_xml":
          parsed = parseP6Xml(decode(bytes));
          break;
        default:
          return { ok: false, error: "Unsupported format." };
      }
    }
    if (!parsed.tasks.length) {
      return {
        ok: false,
        error: parsed.warnings[0] ?? "No tasks found in the file.",
      };
    }
    return { ok: true, format: detected.format, parsed };
  } catch (err) {
    return {
      ok: false,
      error: `Could not read file: ${(err as Error).message}`,
    };
  }
}
