import type { ImportFormat } from "@/modules/schedule/import/types";

export type FormatCapability = "full" | "partial" | "unsupported";

export type CentreFormatBadge = {
  id: string;
  label: string;
  extensions: string;
  import: FormatCapability;
  export: FormatCapability;
  note?: string;
  /** Maps to ImportFormat when this badge is an import path. */
  importFormat?: ImportFormat;
};

/** Currently supported schedule interchange — matches audit matrix. */
export const CENTRE_FORMAT_BADGES: CentreFormatBadge[] = [
  {
    id: "pmtu",
    label: "PMTU",
    extensions: ".pmtu",
    import: "full",
    export: "full",
    note: "Native schedule-only package v1 (ZIP + manifest + checksums)",
  },
  {
    id: "mspdi",
    label: "MSPDI",
    extensions: ".xml",
    import: "full",
    export: "full",
    note: "Canonical interchange",
    importFormat: "msp_xml",
  },
  {
    id: "mpp",
    label: "MPP",
    extensions: ".mpp",
    import: "full",
    export: "unsupported",
    note: "Via Java MPXJ → MSPDI (no MPPWriter)",
    importFormat: "mpp",
  },
  {
    id: "mpx",
    label: "MPX",
    extensions: ".mpx",
    import: "full",
    export: "unsupported",
    note: "Via Java MPXJ → MSPDI",
    importFormat: "mpx",
  },
  {
    id: "mpt",
    label: "MPT",
    extensions: ".mpt",
    import: "full",
    export: "unsupported",
    note: "Via Java MPXJ → MSPDI",
    importFormat: "mpt",
  },
  {
    id: "csv",
    label: "CSV",
    extensions: ".csv",
    import: "partial",
    export: "unsupported",
    importFormat: "csv",
  },
  {
    id: "xlsx",
    label: "Excel",
    extensions: ".xlsx",
    import: "partial",
    export: "unsupported",
    importFormat: "excel",
  },
  {
    id: "xer",
    label: "P6 XER",
    extensions: ".xer",
    import: "partial",
    export: "partial",
    note: "Import: Node mapper. Export: MPXJ after MSPDI",
    importFormat: "p6_xer",
  },
  {
    id: "p6_xml",
    label: "P6 XML",
    extensions: ".xml",
    import: "partial",
    export: "unsupported",
    note: "Activity / WBS mapper (not MPXJ)",
    importFormat: "p6_xml",
  },
  {
    id: "asta",
    label: "Asta",
    extensions: ".pp",
    import: "full",
    export: "unsupported",
    note: "Via Java MPXJ → MSPDI",
    importFormat: "asta",
  },
  {
    id: "phoenix",
    label: "Phoenix",
    extensions: ".ppx",
    import: "full",
    export: "unsupported",
    note: "Via Java MPXJ → MSPDI",
    importFormat: "phoenix",
  },
  {
    id: "ganttproject",
    label: "GanttProject",
    extensions: ".gan",
    import: "full",
    export: "unsupported",
    note: "Via Java MPXJ → MSPDI",
    importFormat: "ganttproject",
  },
  {
    id: "planner",
    label: "Planner",
    extensions: ".planner",
    import: "full",
    export: "unsupported",
    note: "Via Java MPXJ → MSPDI",
    importFormat: "planner",
  },
];

export const CENTRE_ACCEPT =
  ".xml,.csv,.xlsx,.xer,.mpp,.mpt,.mpx,.pp,.ppx,.gan,.planner,text/xml,application/xml,text/csv";

export function capabilityTone(
  cap: FormatCapability
): "full" | "partial" | "none" {
  if (cap === "full") return "full";
  if (cap === "partial") return "partial";
  return "none";
}
