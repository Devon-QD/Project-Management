import { mppRefuseMessage, mppSidecarStatus } from "@/modules/schedule/import/mpp-sidecar";
import { detectMspXml, stripXmlNs } from "@/modules/schedule/import/msp-xml";
import { detectP6Xml } from "@/modules/schedule/import/p6-xml";
import { MAX_IMPORT_BYTES, type ImportFormat } from "@/modules/schedule/import/types";

const OLE_MPP = [0xd0, 0xcf, 0x11, 0xe0];

export type DetectResult =
  | { ok: true; format: ImportFormat }
  | { ok: false; error: string };

export function detectImportFormat(filename: string, bytes: Uint8Array): DetectResult {
  if (bytes.byteLength > MAX_IMPORT_BYTES) {
    return { ok: false, error: `File is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB.` };
  }
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (ext === "mpp" || looksLikeOle(bytes)) {
    if (!mppSidecarStatus().ready) {
      return { ok: false, error: mppRefuseMessage() };
    }
    return { ok: true, format: "mpp" };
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
  if (ext !== "xml") {
    return {
      ok: false,
      error:
        "Use MS Project XML (.xml), native .mpp, CSV / Excel (.csv, .xlsx), or Primavera XER (.xer).",
    };
  }
  const text = new TextDecoder().decode(bytes);
  if (detectP6Xml(text)) {
    return { ok: true, format: "p6_xml" };
  }
  const stripped = stripXmlNs(text);
  if (/<APIBusinessObjects[\s>]/.test(stripped) || /<Project[\s>][\s\S]*<Activity[\s>]/.test(stripped)) {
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

function looksLikeOle(bytes: Uint8Array) {
  if (bytes.length < 8) return false;
  return OLE_MPP.every((b, i) => bytes[i] === b);
}
