"use client";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  downloadValidationReport,
  reportPayloadFromValidation,
} from "@/modules/schedule/import/validation-report";
import type {
  ImportValidationReport,
  ValidationIssue,
  ValidationSeverity,
} from "@/modules/schedule/import/types";

const SEV_CLASS: Record<ValidationSeverity, string> = {
  error: "border-destructive/40 bg-destructive/10 text-destructive",
  warning: "border-health-at-risk/40 bg-health-at-risk/10 text-health-at-risk",
  info: "border-info/40 bg-info/10 text-info",
};

const SEV_LABEL: Record<ValidationSeverity, string> = {
  error: "Error",
  warning: "Warning",
  info: "Info",
};

type Props = {
  filename: string;
  format: string;
  name: string;
  validation?: ImportValidationReport | null;
  /** Compact one-liner from Agent A summarizeValidationStats. */
  summary?: string | null;
  loading?: boolean;
  className?: string;
};

function IssueRow({ issue }: { issue: ValidationIssue }) {
  const hasChildren = Boolean(issue.children?.length);
  const body = (
    <>
      <span className="font-medium">{SEV_LABEL[issue.severity]}</span>
      {" · "}
      <span className="font-mono">{issue.code}</span>
      {" — "}
      {issue.message}
    </>
  );

  if (!hasChildren) {
    return (
      <li
        className={`border px-2 py-1 ${SEV_CLASS[issue.severity]}`}
        data-severity={issue.severity}
        data-code={issue.code}
      >
        {body}
      </li>
    );
  }

  return (
    <li
      className={`border ${SEV_CLASS[issue.severity]}`}
      data-severity={issue.severity}
      data-code={issue.code}
      data-collapsed-unsupported="true"
    >
      <details className="group">
        <summary className="cursor-pointer list-none px-2 py-1 marker:content-none [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-start gap-1">
            <span
              className="text-muted-foreground mt-0.5 shrink-0 select-none group-open:hidden"
              aria-hidden
            >
              ▸
            </span>
            <span
              className="text-muted-foreground mt-0.5 hidden shrink-0 select-none group-open:inline"
              aria-hidden
            >
              ▾
            </span>
            <span>{body}</span>
          </span>
        </summary>
        <ul className="border-t border-current/10 max-h-32 space-y-0.5 overflow-auto px-2 py-1 pl-5">
          {issue.children!.map((child, idx) => (
            <li
              key={`${child.code}-${idx}`}
              className="text-muted-foreground font-mono text-[11px]"
              data-code={child.code}
            >
              {child.message}
              {child.sample ? ` — ${child.sample}` : ""}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

export function ValidationIssuesPanel({
  filename,
  format,
  name,
  validation,
  summary,
  loading,
  className,
}: Props) {
  if (loading) {
    return (
      <div
        className={`space-y-2 border p-3 ${className ?? ""}`}
        data-msp-validation-skeleton
        aria-busy="true"
      >
        <Skeleton className="h-4 w-40 rounded-none" />
        <Skeleton className="h-3 w-full rounded-none" />
        <Skeleton className="h-3 w-5/6 rounded-none" />
        <Skeleton className="h-3 w-2/3 rounded-none" />
      </div>
    );
  }

  if (!validation) {
    return (
      <div
        className={`text-muted-foreground border border-dashed p-3 text-xs ${className ?? ""}`}
        data-msp-validation-empty
      >
        Validation report not attached to this preview yet.
      </div>
    );
  }

  const { issues, stats } = validation;
  const ordered: ValidationIssue[] = [
    ...issues.filter((i) => i.severity === "error"),
    ...issues.filter((i) => i.severity === "warning"),
    ...issues.filter((i) => i.severity === "info"),
  ];

  function download(fmt: "text" | "json") {
    downloadValidationReport(
      reportPayloadFromValidation({ filename, format, name }, validation!),
      fmt
    );
  }

  return (
    <div
      className={`space-y-2 border p-3 ${className ?? ""}`}
      data-msp-validation
      data-can-apply={stats.canApply ? "true" : "false"}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Validation</h3>
          <p className="text-muted-foreground text-xs">
            {summary ??
              `${stats.errorCount} error(s) · ${stats.warningCount} warning(s) · ${stats.infoCount} info`}
          </p>
          {!stats.canApply ? (
            <p className="text-destructive mt-1 text-xs font-medium" role="alert">
              Blocking errors — fix the file or choose another before apply.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 rounded-none text-xs"
            data-msp-validation-download="text"
            onClick={() => download("text")}
          >
            Download report
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 rounded-none text-xs"
            data-msp-validation-download="json"
            onClick={() => download("json")}
          >
            JSON
          </Button>
        </div>
      </div>

      {ordered.length === 0 ? (
        <p className="text-muted-foreground text-xs" data-msp-validation-clean>
          No validation issues.
        </p>
      ) : (
        <ul className="max-h-48 space-y-1 overflow-auto text-xs">
          {ordered.slice(0, 80).map((issue, idx) => (
            <IssueRow key={`${issue.code}-${issue.uid ?? ""}-${idx}`} issue={issue} />
          ))}
          {ordered.length > 80 ? (
            <li className="text-muted-foreground">
              …and {ordered.length - 80} more (see download).
            </li>
          ) : null}
        </ul>
      )}
    </div>
  );
}
