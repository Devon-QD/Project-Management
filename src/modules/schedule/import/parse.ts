import {
  parseCsvSchedule,
  parseXlsxSchedule,
} from "@/modules/schedule/import/csv-schedule";
import { detectImportFormat } from "@/modules/schedule/import/detect";
import { convertMppBytes } from "@/modules/schedule/import/mpp-sidecar";
import { parseMspProject } from "@/modules/schedule/import/msp-xml";
import { parseP6Xer } from "@/modules/schedule/import/p6-xer";
import { parseP6Xml } from "@/modules/schedule/import/p6-xml";
import type {
  CanonicalSchedule,
  CsvRemap,
  ImportFormat,
} from "@/modules/schedule/import/types";

export type ParseScheduleResult =
  | { ok: true; format: ImportFormat; parsed: CanonicalSchedule }
  | { ok: false; error: string };

function decode(bytes: Uint8Array) {
  return new TextDecoder().decode(bytes);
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
    switch (detected.format) {
      case "mpp": {
        const converted = convertMppBytes(bytes);
        if (!converted.ok) return converted;
        parsed = parseMspProject(converted.xml);
        parsed = {
          ...parsed,
          format: "mpp",
          recomputed: [
            {
              field: "native_mpp",
              reason:
                "Converted from native .mpp via Java MPXJ sidecar to MSPDI XML, then this wizard.",
            },
            ...parsed.recomputed,
          ],
        };
        break;
      }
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
