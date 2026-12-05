/**
 * Which rows and dates a printed view shows. Same rules as the Gantt: the
 * view's horizon (lookahead keeps the next 21 days' work), its quick filter
 * (matches plus their parents), and its date window. The printout is the
 * whole outline, never the collapsed state of someone's screen.
 */
import {
  buildGanttRows,
  dayToIso,
  isoToDay,
  timelineRange,
  type GanttRow,
  type Span,
} from "@/modules/schedule/gantt-model";
import { keepWithAncestors, rowMatches } from "@/modules/schedule/gantt-filters";
import { filterLookaheadTasks, lookaheadSpan } from "@/modules/schedule/lookahead";
import { windowedRange, type GanttViewSettings } from "@/modules/schedule/view-settings";
import type { Task } from "@/modules/tasks/store";
import type { CustomFieldDef } from "@/lib/formula/fields";
import type { WireValue } from "@/lib/formula/indicators";
import { compareSortValues, fieldFilterMatches, fieldSortValue } from "@/modules/custom-fields/display";

export function printRows(input: {
  tasks: Task[];
  settings: GanttViewSettings;
  /** Data date as a day number (what "today" means on the printout). */
  today: number;
  critical: (id: string) => boolean;
  actorId?: string;
  /** Resource id → its task ids (from the overallocation result). */
  resourceTasks?: Record<string, string[]>;
  /** The task's deadline, its contract's when it has one (`deadlineOf`). */
  deadline?: (task: Task) => string | null;
  /** Custom task fields (1.22), for the view's field filter and sort. */
  fields?: {
    defs: readonly CustomFieldDef[];
    value: (taskId: string, key: string) => WireValue | undefined;
  };
}): GanttRow[] {
  const { settings, today } = input;
  const base =
    settings.horizon === "lookahead"
      ? filterLookaheadTasks(input.tasks, dayToIso(today))
      : input.tasks;
  const fields = input.fields;
  const defOf = (key: string) => fields?.defs.find((d) => d.key === key);
  const sortDef = settings.sort ? defOf(settings.sort.key) : undefined;
  const sort = settings.sort;
  const order =
    fields && sortDef && sort
      ? (a: Task, b: Task) =>
          compareSortValues(
            fieldSortValue(sortDef, fields.value(a.id, sort.key)),
            fieldSortValue(sortDef, fields.value(b.id, sort.key)),
            sort.dir
          )
      : undefined;
  const fieldFilter = settings.fieldFilter;
  const filterDef = fieldFilter ? defOf(fieldFilter.key) : undefined;
  if (!settings.filter && !filterDef) return buildGanttRows(base, new Set(), order);
  const todayIso = dayToIso(today);
  const matchesField = (taskId: string) =>
    !fields || !filterDef || !fieldFilter
      ? true
      : fieldFilterMatches(filterDef, fields.value(taskId, fieldFilter.key), fieldFilter, todayIso);
  if (!settings.filter) {
    const ids = new Set(
      buildGanttRows(base, new Set())
        .filter((r) => matchesField(r.task.id))
        .map((r) => r.task.id)
    );
    return buildGanttRows(keepWithAncestors(base, ids), new Set(), order);
  }
  const resourceTaskIds = settings.filter.startsWith("res:")
    ? new Set(input.resourceTasks?.[settings.filter.slice(4)] ?? [])
    : undefined;
  const ctx = {
    today,
    critical: input.critical,
    actorId: input.actorId,
    resourceTaskIds,
    deadline: input.deadline,
  };
  const ids = new Set(
    buildGanttRows(base, new Set())
      .filter((r) => rowMatches(settings.filter!, r, ctx) && matchesField(r.task.id))
      .map((r) => r.task.id)
  );
  return buildGanttRows(keepWithAncestors(base, ids), new Set(), order);
}

/** The printed date range: the programme's (padded to the zoom) clipped to the window. */
export function printRange(rows: GanttRow[], settings: GanttViewSettings, today: number): Span {
  if (settings.horizon === "lookahead") return lookaheadSpan(today);
  return windowedRange(
    timelineRange(
      rows.map((r) => r.span),
      today,
      settings.zoom
    ),
    settings.window,
    isoToDay
  );
}
