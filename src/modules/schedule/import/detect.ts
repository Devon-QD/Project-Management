import { mppRefuseMessage, mppSidecarStatus } from "@/modules/schedule/import/mpp-sidecar";
import { detectMspXml, stripXmlNs } from "@/modules/schedule/import/msp-xml";
import { detectP6Xml } from "@/modules/schedule/import/p6-xml";
import { formatMb, importLimits } from "@/modules/schedule/import/limits";
import {
  MPXJ_CONVERT_EXT,
  type ImportFormat,
  type MpxjConvertFormat,
} from "@/modules/schedule/import/types";

const OLE_MPP = [0xd0, 0xcf, 0x11, 0xe0];
/** Bytes read to tell Project XML from P6 XML. */
export const XML_SNIFF_BYTES = 4 * 1024 * 1024;

export type DetectResult =
  | { ok: true; format: ImportFormat }
  | { ok: false; error: string };

const ACCEPT_HINT =
  "Use MS Project XML (.xml), native .mpp / .mpt / .mpx, CSV / Excel (.csv, .xlsx), Primavera XER (.xer), Asta (.pp), Phoenix (.ppx), GanttProject (.gan), or Planner (.planner).";

/**
 * Formats read without holding the whole file (1.27.0): Project XML is
 * streamed, .mpp/.mpt converts to XML on disk. Everything else is parsed in
 * memory and keeps the lower buffered cap.
 */
export function isStreamedFormat(format: ImportFormat) {
  return format === "msp_xml" || format === "mpp" || format === "mpt";
}

/** The size cap for a detected format, or an error naming it. */
export function sizeError(format: ImportFormat, byteLength: number): string | null {
  const limits = importLimits();
  const max = isStreamedFormat(format) ? limits.maxUploadBytes : limits.maxBufferedBytes;
  if (byteLength <= max) return null;
  return isStreamedFormat(format)
    ? `File is ${formatMb(byteLength)}; the limit is ${formatMb(max)}.`
    : `This ${format === "excel" ? "Excel" : format === "csv" ? "CSV" : format.toUpperCase()} file is ${formatMb(byteLength)}; files of this type are read whole and are limited to ${formatMb(max)}. Microsoft Project XML or .mpp files can be up to ${formatMb(limits.maxUploadBytes)}.`;
}

export function detectImportFormat(filename: string, bytes: Uint8Array): DetectResult {
  const detected = detectImportFormatOnly(filename, bytes);
  if (!detected.ok) return detected;
  const tooBig = sizeError(detected.format, bytes.byteLength);
  return tooBig ? { ok: false, error: tooBig } : detected;
}

/** Format from the name and leading bytes; no size cap for the format. */
export function detectImportFormatOnly(filename: string, bytes: Uint8Array): DetectResult {
  if (bytes.byteLength > importLimits().maxUploadBytes) {
    return { ok: false, error: `File is ${formatMb(bytes.byteLength)}; the limit is ${formatMb(importLimits().maxUploadBytes)}.` };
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
    // The head is enough to tell Project from P6 (a 100 MB file is not decoded twice).
    const text = new TextDecoder().decode(bytes.subarray(0, XML_SNIFF_BYTES));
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
    const msProjectRoot =
      bytes.byteLength > XML_SNIFF_BYTES &&
      /<Project[^>]*xmlns="http:\/\/schemas\.microsoft\.com\/project"/.test(text);
    if (!detectMspXml(text) && !msProjectRoot) {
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
