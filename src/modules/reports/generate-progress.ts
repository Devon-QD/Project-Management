import { includedSections, REPORT_COVERAGE } from "@/modules/reports/coverage";
import type { ProjectReportData } from "@/modules/reports/types";

export type GeneratePhase =
  | "project"
  | "schedule"
  | "modules"
  | "narrative"
  | "save"
  | "email";

export type PdfPhase = "opening" | "rendering" | "writing";

export const GENERATE_LOAD_CAP: Record<GeneratePhase, number> = {
  project: 12,
  schedule: 38,
  modules: 72,
  narrative: 88,
  save: 99,
  email: 99,
};

export const PDF_LOAD_CAP: Record<PdfPhase, number> = {
  opening: 22,
  rendering: 72,
  writing: 99,
};

export const GENERATE_SECTION_TOTAL = new Set(
  REPORT_COVERAGE.map((row) => row.section)
).size;

export type GenerateProgressSummary = {
  tasks: number;
  ganttRows: number;
  costLines: number;
  packages: number;
  sectionCount: number;
  sectionTotal: number;
  recipients?: number;
};

export function summarizeGenerateProgress(
  d: ProjectReportData,
  extras?: { recipients?: number }
): GenerateProgressSummary {
  const sections = includedSections(d);
  return {
    tasks: d.summary.taskCount,
    ganttRows: d.schedule.gantt.rows.length + d.schedule.gantt.hiddenCount,
    costLines: d.cost.lines.length,
    packages: d.procurement.packages.length,
    sectionCount: sections.length,
    sectionTotal: GENERATE_SECTION_TOTAL,
    recipients: extras?.recipients,
  };
}

export function generateStatusLine(
  phase: GeneratePhase,
  summary: GenerateProgressSummary | null
): string {
  switch (phase) {
    case "project":
      return "Loading project…";
    case "schedule":
      return summary
        ? `Building schedule… ${summary.tasks} of ${summary.tasks} tasks`
        : "Building schedule…";
    case "modules":
      return summary
        ? `Collecting modules… ${summary.sectionCount} of ${summary.sectionTotal} sections`
        : "Collecting modules…";
    case "narrative":
      return "Writing assessment…";
    case "save":
      return summary
        ? `Saving report… ${summary.tasks} tasks · ${summary.sectionCount} sections`
        : "Saving report…";
    case "email":
      if (summary?.recipients != null) {
        return `Sending e-mail… ${summary.recipients} of ${summary.recipients} recipients`;
      }
      return "Sending e-mail…";
  }
}

export function pdfStatusLine(phase: PdfPhase): string {
  switch (phase) {
    case "opening":
      return "Opening report…";
    case "rendering":
      return "Rendering print layout…";
    case "writing":
      return "Writing PDF…";
  }
}

export function generateDescription(phase: GeneratePhase): string {
  if (phase === "save" || phase === "email") {
    return "Writing the snapshot. This window stays until the report is ready.";
  }
  return "Stay on this page until the report is ready.";
}

export function pdfDescription(phase: PdfPhase): string {
  if (phase === "writing") {
    return "Writing the PDF. This window stays until the download starts.";
  }
  return "Stay on this page until the PDF is ready.";
}
