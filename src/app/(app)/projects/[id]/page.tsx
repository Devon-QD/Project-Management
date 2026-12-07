import Link from "next/link";
import { notFound } from "next/navigation";

import { PageShell } from "@/components/page-shell";
import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireSession } from "@/modules/auth/actions";
import { getProjectWorkspaceAction } from "@/modules/projects/actions";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import {
  isBlankTemplate,
  isBlankTemplateHintDescription,
} from "@/modules/projects/store";
import { tzDateIso } from "@/lib/schedule/progress";
import { dueCounts } from "@/modules/tasks/overdue";
import { OverdueTile } from "@/modules/tasks/overdue-tile";
import { listTasks } from "@/modules/tasks/store";
import { computeProjectFieldValues } from "@/modules/custom-fields/compute";
import { fieldCellView } from "@/modules/custom-fields/display";
import { FieldCell } from "@/modules/custom-fields/indicator-icon";
import { fieldDefsFor } from "@/modules/custom-fields/store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

type Props = { params: Promise<{ id: string }> };

export default async function ProjectOverviewPage({ params }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "projects.view");
  const { id } = await params;
  const data = await getProjectWorkspaceAction(id);
  if (!data) notFound();
  const { project, members } = data;
  const tasks = listTasks(id);
  const today = tzDateIso();
  // Every project field: typed-in values and formulas worked out now.
  const fieldDefs = fieldDefsFor("project");
  const fieldValues = computeProjectFieldValues([project], () => tasks, { defs: fieldDefs, today })[project.id] ?? {};
  // Blank-template picker hint was historically copied onto imports — hide it.
  const description = isBlankTemplateHintDescription(project.description)
    ? ""
    : project.description;

  return (
    <PageShell className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Details</h2>
        <p className="text-muted-foreground text-sm">
          {description || "No description."}
        </p>
        <dl className="grid gap-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Start</dt>
            <dd>{project.start_date ?? "—"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">End</dt>
            <dd>{project.end_date ?? "—"}</dd>
          </div>
          {fieldDefs.map((f) => {
            const view = fieldCellView(f, fieldValues[f.key], today);
            return (
              <div key={f.id} className="flex justify-between gap-4" data-field-key={f.key}>
                <dt className="text-muted-foreground" title={f.formula ? `${f.label} = ${f.formula}` : undefined}>
                  {f.label}
                </dt>
                <dd className="flex items-center gap-1.5">
                  {view.text || view.icon ? <FieldCell view={view} testId={`project-field-${f.key}`} /> : "—"}
                </dd>
              </div>
            );
          })}
        </dl>
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Snapshot</h2>
        <OverdueTile
          counts={dueCounts(tasks, today)}
          href={`/projects/${id}/tasks?due=behind_plan`}
        />
        <ul className="text-sm">
          <li>
            {tasks.length} task{tasks.length === 1 ? "" : "s"}
            {isBlankTemplate(project.template_id)
              ? tasks.length === 0
                ? " (no preset WBS — add your own)"
                : " (imported or custom)"
              : " (from template or added)"}
          </li>
          <li>{members.length} team member(s)</li>
          <li>
            Done: {tasks.filter((t) => t.status === "done").length} · In
            progress:{" "}
            {tasks.filter((t) => t.status === "in_progress").length}
          </li>
          <li>
            <Link
              href={`/projects/${id}/tasks`}
              className="text-primary underline"
            >
              Add tasks
            </Link>
            {" · "}
            <Link
              href={`/projects/${id}/tasks`}
              className="text-primary underline"
            >
              WBS table
            </Link>
            {procurementEnabled(project) ? (
              <>
                {" · "}
                <Link
                  href={`/projects/${id}/procurement`}
                  className="text-primary underline"
                >
                  Procurement hub
                </Link>
              </>
            ) : null}
          </li>
        </ul>
      </section>
    </PageShell>
  );
}
