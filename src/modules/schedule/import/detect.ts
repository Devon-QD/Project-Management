import { mppRefuseMessage, mppSidecarStatus } from "@/modules/schedule/import/mpp-sidecar";
import { detectMspXml, stripXmlNs } from "@/modules/schedule/import/msp-xml";
import { detectP6Xml } from "@/modules/schedule/import/p6-xml";
import {
  MAX_IMPORT_BYTES,
  MPXJ_CONVERT_EXT,
  type ImportFormat,
  type MpxjConvertFormat,
} from "@/modules/schedule/import/types";

const OLE_MPP = [0xd0, 0xcf, 0x11, 0xe0];

export type DetectResult =
  | { ok: true; format: ImportFormat }
  | { ok: false; error: string };

const ACCEPT_HINT =
  "Use MS Project XML (.xml), native .mpp / .mpt / .mpx, CSV / Excel (.csv, .xlsx), Primavera XER (.xer), Asta (.pp), Phoenix (.ppx), GanttProject (.gan), or Planner (.planner).";

export function detectImportFormat(filename: string, bytes: Uint8Array): DetectResult {
  if (bytes.byteLength > MAX_IMPORT_BYTES) {
    return { ok: false, error: `File is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB.` };
  }
  const ext = filename.toLowerCase().split(".").pop() ?? "";

  // Known MPXJ convert extensions first (before OLE sniff — .xls is also OLE).
  const mpxjFmt = MPXJ_CONVERT_EXT[ext];
  if (mpxjFmt) {
    return detectMpxjConvert(mpxjFmt, bytes);
  }

  if (ext === "csv" || ext === "txt") {
    return { ok: true, format: "csv" };
  }
  if (ext === "xlsx" || ext === "xls") {
    if (ext === "xls") {
      return {
        ok: false,
        error: "Legacy .xls is not supported. Save as .xlsx or CSV, or MS Project XML.",
      };
    }
    return { ok: true, format: "excel" };
  }
  if (ext === "xer") {
    return { ok: true, format: "p6_xer" };
  }
  if (ext === "pmxml") {
    // Primavera P6 XML export saved with its own extension.
    return { ok: true, format: "p6_xml" };
  }
  if (ext === "xml") {
    const text = new TextDecoder().decode(bytes);
    if (detectP6Xml(text)) {
      return { ok: true, format: "p6_xml" };
    }
    const stripped = stripXmlNs(text);
    if (
      /<APIBusinessObjects[\s>]/.test(stripped) ||
      /<Project[\s>][\s\S]*<Activity[\s>]/.test(stripped)
    ) {
      return { ok: true, format: "p6_xml" };
    }
    if (!detectMspXml(text)) {
      return {
        ok: false,
        error:
          "This XML is not an MS Project (MSPDI) file or a recognised Primavera P6 XML. Export XML from Microsoft Project, or use a P6 XER.",
      };
    }
    return { ok: true, format: "msp_xml" };
  }

  // Extensionless / misnamed OLE compound → native Project binary.
  if (looksLikeOle(bytes)) {
    return detectMpxjConvert("mpp", bytes);
  }

  return { ok: false, error: ACCEPT_HINT };
}

function detectMpxjConvert(
  format: MpxjConvertFormat,
  _bytes: Uint8Array
): DetectResult {
  if (!mppSidecarStatus().ready) {
    return { ok: false, error: mppRefuseMessage(format) };
  }
  return { ok: true, format };
}

function looksLikeOle(bytes: Uint8Array) {
  if (bytes.length < 8) return false;
  return OLE_MPP.every((b, i) => bytes[i] === b);
}
