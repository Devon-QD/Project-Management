import type { Metadata } from "next";

import { requirePermissionOrRedirect } from "@/lib/permissions/guard";
import { requireProjectOrNotFound } from "@/lib/live/resolve-project";
import { hasPermission } from "@/lib/permissions/check";
import { canWriteProject } from "@/lib/permissions/project-acl";
import { orgDisplayName } from "@/lib/org/settings-store";
import { reloadSqlCollections } from "@/lib/persistence/sync";
import { tzDateIso } from "@/lib/schedule/progress";
import { requireSession } from "@/modules/auth/actions";
import { contractMilestones } from "@/modules/contracts/gantt-milestones";
import { getPrimaryContract } from "@/modules/contracts/store";
import { getGanttAction } from "@/modules/schedule/actions";
import { listResources } from "@/modules/schedule/import/store";
import { parsePaper } from "@/modules/schedule/print-layout";
import { SchedulePrint } from "@/modules/schedule/schedule-print";
import { computeBuiltinFieldValues } from "@/modules/custom-fields/compute";
import { BUILTIN_DEFS, builtinKeysIn } from "@/modules/schedule/builtin-fields";
import { reportPreset, reportViewSettings } from "@/modules/schedule/report-presets";
import { defaultViewSettings, parseViewSettings, viewFieldKeys } from "@/modules/schedule/view-settings";
import { listViewsFor } from "@/modules/schedule/views-store";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export const metadata: Metadata = { title: "Programme (print)" };

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    view?: string;
    /** Gantt settings handed over when no saved view is picked (JSON). */
    s?: string;
    paper?: string;
    fit?: string;
    rev?: string;
    date?: string;
  }>;
};

function isoOrNull(v: string | undefined) {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

/**
 * The Gantt for one view on A3 / A1 / Letter landscape, page by page, with
 * a title block, legend and repeated header rows. "Print or save as PDF"
 * uses the browser's own print dialog; nothing is rendered on the server.
 */
export default async function SchedulePrintPage({ params, searchParams }: Props) {
  const session = await requireSession();
  await requirePermissionOrRedirect(session, "schedule.view");
  const { id } = await params;
  const sp = await searchParams;
  const project = await requireProjectOrNotFound(id, session);
  const data = await getGanttAction(id);
  await reloadSqlCollections(new Set(["schedule_views"]));
  const canShare =
    canWriteProject(session, id) &&
    hasPermission(session, "schedule.edit", { projectId: id });
  const views = listViewsFor(id, { userId: session.sub, canEditShared: canShare }).map(
    (v) => ({ id: v.id, name: v.name, shared: v.shared, settings: v.settings })
  );
  let screen = null;
  if (sp.s) {
    try {
      screen = parseViewSettings(JSON.parse(sp.s));
    } catch {
      screen = null;
    }
  }
  // A standard report (1.39): its filter, columns, sort and group over the settings handed over.
  const report = sp.view?.startsWith("report:") ? reportPreset(sp.view.slice("report:".length)) : null;
  if (report) screen = reportViewSettings(report, screen ?? defaultViewSettings());
  const resourceNames = Object.fromEntries(listResources(id).map((r) => [r.id, r.name]));
  // Built-in fields any of these views shows, filters or groups by (1.37).
  const builtinKeys = builtinKeysIn([
    ...views.flatMap((v) => viewFieldKeys(parseViewSettings(v.settings))),
    ...(screen ? viewFieldKeys(screen) : []),
  ]);
  const builtins = builtinKeys.length
    ? computeBuiltinFieldValues(id, data.tasks, builtinKeys, { cpm: data.cpm, contractDeadlines: data.contractDeadlines })
    : null;
  const fields = data.fields
    ? {
        ...data.fields,
        defs: [...data.fields.defs, ...BUILTIN_DEFS],
        values: { ...data.fields.values, ...(builtins?.values ?? {}) },
      }
    : null;

  return (
    <SchedulePrint
      projectId={id}
      project={{ code: project.code, name: project.name }}
      company={orgDisplayName(session.org_id)}
      tasks={data.tasks}
      cpm={data.cpm}
      contractDeadlines={data.contractDeadlines}
      baselines={data.baselines}
      workCalendar={data.workCalendar}
      contractMilestones={contractMilestones(getPrimaryContract(id))}
      resourceTasks={data.overallocation?.resourceTasks}
      resourceNames={resourceNames}
      today={tzDateIso()}
      actorId={session.sub}
      views={views}
      fields={fields}
      initial={{
        view: report ? null : (sp.view ?? null),
        screen,
        report: report ? { id: report.id, name: report.name, description: report.description } : null,
        paper: parsePaper(sp.paper),
        fit: sp.fit !== "0",
        revision: (sp.rev ?? "").slice(0, 40),
        dataDate: isoOrNull(sp.date),
      }}
    />
  );
}
