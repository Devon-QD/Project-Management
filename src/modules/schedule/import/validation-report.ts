import type {
  ImportPreviewStats,
  ImportValidationReport,
  ValidationIssue,
} from "@/modules/schedule/import/types";

export type ValidationReportPayload = {
  filename: string;
  format: string;
  name: string;
  generatedAt?: string;
  issues: ValidationIssue[];
  stats: ImportPreviewStats;
};

/** Flatten collapsed unsupported summaries into a full per-field appendix. */
export function collectUnsupportedAppendix(
  issues: ValidationIssue[]
): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  for (const issue of issues) {
    if (issue.children?.length) {
      out.push(...issue.children);
    }
  }
  return out;
}

/** Stable JSON for download / Agent C wiring — summary issues + optional appendix. */
export function formatValidationReportJson(
  payload: ValidationReportPayload
): string {
  const appendix = collectUnsupportedAppendix(payload.issues);
  const body = {
    filename: payload.filename,
    format: payload.format,
    name: payload.name,
    generatedAt: payload.generatedAt ?? new Date().toISOString(),
    stats: payload.stats,
    issues: payload.issues,
    ...(appendix.length
      ? { unsupportedAppendix: appendix }
      : {}),
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

/** Plain-text report: compact summaries first, full unsupported detail in appendix. */
export function formatValidationReportText(
  payload: ValidationReportPayload
): string {
  const at = payload.generatedAt ?? new Date().toISOString();
  const s = payload.stats;
  const appendix = collectUnsupportedAppendix(payload.issues);
  const lines: string[] = [
    "EdgeProjects schedule import — validation report",
    `Generated: ${at}`,
    `File: ${payload.filename}`,
    `Format: ${payload.format}`,
    `Project name: ${payload.name || "(none)"}`,
    "",
    "Stats",
    `  tasks: ${s.taskCount} (milestones ${s.milestoneCount}, summaries ${s.summaryCount})`,
    `  calendars: ${s.calendarCount}`,
    `  resources: ${s.resourceCount}`,
    `  assignments: ${s.assignmentCount}`,
    `  span: ${s.spanStart ?? "—"} → ${s.spanEnd ?? "—"}` +
      (s.spanCalendarDays != null ? ` (${s.spanCalendarDays} calendar days)` : ""),
    `  cost total: ${s.costTotal ?? "—"}`,
    `  critical tasks (CPM): ${s.criticalTaskCount}`,
    `  duplicate UIDs: ${s.duplicateUidCount}`,
    `  invalid dates: ${s.invalidDateCount}`,
    `  circular deps: ${s.circularDepCount}`,
    `  truncated @500: ${s.truncated ? "yes" : "no"}`,
    `  can apply: ${s.canApply ? "yes" : "no"}`,
    `  issues: ${s.errorCount} error(s), ${s.warningCount} warning(s), ${s.infoCount} info`,
    "",
  ];

  const bySev = {
    error: payload.issues.filter((i) => i.severity === "error"),
    warning: payload.issues.filter((i) => i.severity === "warning"),
    info: payload.issues.filter((i) => i.severity === "info"),
  } as const;

  for (const sev of ["error", "warning", "info"] as const) {
    const list = bySev[sev];
    lines.push(`${sev.toUpperCase()}S (${list.length})`);
    if (!list.length) {
      lines.push("  (none)");
    } else {
      for (const issue of list) {
        lines.push(formatIssueLine(issue));
        if (issue.children?.length) {
          lines.push(
            `    └ ${issue.children.length} field(s) — see Unsupported fields appendix`
          );
        }
      }
    }
    lines.push("");
  }

  if (appendix.length) {
    lines.push(`UNSUPPORTED FIELDS APPENDIX (${appendix.length})`);
    lines.push(
      "  Full per-field detail collapsed in the summary above."
    );
    for (const issue of appendix) {
      lines.push(formatIssueLine(issue));
    }
    lines.push("");
  }

  return lines.join("\n");
}

function formatIssueLine(issue: ValidationIssue): string {
  const where =
    issue.uid != null
      ? ` uid=${issue.uid}`
      : issue.area
        ? ` ${issue.area}`
        : "";
  const sample = issue.sample ? ` — ${issue.sample}` : "";
  return `  [${issue.code}]${where} ${issue.message}${sample}`;
}

export function validationReportBasename(filename: string): string {
  const base = filename.replace(/\.[^.]+$/, "") || "schedule";
  return `${base}-validation`;
}

/** Browser download helper (Agent C / wizard). */
export function downloadValidationReport(
  payload: ValidationReportPayload,
  format: "text" | "json" = "text"
): void {
  if (typeof document === "undefined") return;
  const body =
    format === "json"
      ? formatValidationReportJson(payload)
      : formatValidationReportText(payload);
  const mime =
    format === "json" ? "application/json;charset=utf-8" : "text/plain;charset=utf-8";
  const ext = format === "json" ? "json" : "txt";
  const blob = new Blob([body], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${validationReportBasename(payload.filename)}.${ext}`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function reportPayloadFromValidation(
  meta: {
    filename: string;
    format: string;
    name: string;
  },
  report: ImportValidationReport
): ValidationReportPayload {
  return {
    filename: meta.filename,
    format: meta.format,
    name: meta.name,
    issues: report.issues,
    stats: report.stats,
  };
}
