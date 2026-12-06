"use client";

import { CircleAlert, CircleCheck, TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";
import type { ProjectCheck } from "@/modules/schedule/import/project-check";

const SHOWN = 8;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * What the Microsoft Project check found in an XML export (1.34): a line
 * when all is well, else the problems, errors first.
 */
export function ProjectCheckNote({ check, className }: { check: ProjectCheck; className?: string }) {
  const counts = `${plural(check.tasks, "task")}, ${plural(check.links, "link")}, ${plural(check.calendars, "calendar")}`;
  const shown = [...check.problems]
    .sort((a, b) => (a.level === b.level ? 0 : a.level === "error" ? -1 : 1))
    .slice(0, SHOWN);
  const more = check.errors + check.warnings - shown.length;
  const Icon = !check.ok ? CircleAlert : check.warnings ? TriangleAlert : CircleCheck;
  return (
    <div
      data-testid="project-check"
      data-project-check={!check.ok ? "errors" : check.warnings ? "warnings" : "clean"}
      role="status"
      className={cn(
        "space-y-1.5 rounded-md border px-3 py-2 text-xs",
        !check.ok ? "border-destructive/50" : check.warnings ? "border-status-at-risk/50" : "border-border",
        className
      )}
    >
      <p className="flex items-start gap-1.5 font-medium">
        <Icon
          className={cn(
            "mt-px size-3.5 shrink-0",
            !check.ok ? "text-destructive" : check.warnings ? "text-status-at-risk" : "text-status-on-track"
          )}
          aria-hidden
        />
        <span>
          {!check.ok
            ? `Microsoft Project may refuse this file or schedule it differently: ${plural(check.errors, "problem")} to fix${
                check.warnings ? `, and ${plural(check.warnings, "warning")}` : ""
              }.`
            : check.warnings
              ? `Checked for Microsoft Project: it opens, but Project will change ${plural(check.warnings, "thing")}.`
              : "Checked for Microsoft Project: no problems found."}{" "}
          <span className="text-muted-foreground font-normal">({counts})</span>
        </span>
      </p>
      {shown.length ? (
        <ul className="text-muted-foreground list-disc space-y-0.5 pl-6" data-testid="project-check-problems">
          {shown.map((p, i) => (
            <li key={i} data-level={p.level}>
              <span className={p.level === "error" ? "text-destructive font-medium" : "font-medium"}>
                {p.level === "error" ? "Error" : "Warning"}:
              </span>{" "}
              {p.message}
            </li>
          ))}
          {more > 0 ? <li>…and {plural(more, "more")}.</li> : null}
        </ul>
      ) : null}
      {!check.schemaChecked ? (
        <p className="text-muted-foreground">The schema part of the check was skipped: this server has no MPXJ jar.</p>
      ) : null}
    </div>
  );
}
