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
import { passesFieldFilter, windowedRange, type GanttViewSettings } from "@/modules/schedule/view-settings";
import type { Task } from "@/modules/tasks/store";
import type { CustomFieldDef } from "@/lib/formula/fields";
import type { WireValue } from "@/lib/formula/indicators";
import { compareSortValues, fieldFilterMatches, fieldSortValue } from "@/modules/custom-fields/display";
import { groupRows, groupTotal } from "@/modules/schedule/gantt-groups";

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
  // Field conditions (1.37: several, And/Or). Highlighting keeps every task.
  const rules = fields ? settings.filters.filter((f) => defOf(f.key)) : [];
  const hiding = rules.length > 0 && !settings.highlight;
  if (!settings.filter && !hiding) return buildGanttRows(base, new Set(), order);
  const todayIso = dayToIso(today);
  const matchesField = (taskId: string) =>
    !fields || !hiding
      ? true
      : passesFieldFilter({ rules, match: settings.filterMatch }, (rule) =>
          fieldFilterMatches(defOf(rule.key)!, fields.value(taskId, rule.key), rule, todayIso)
        );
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

/**
 * Group by (1.37) on paper: each group prints as a summary row ("Status:
 * In progress (4)") spanning its tasks, with its totals in the field
 * columns, and its tasks under it. Null when the view isn't grouped.
 */
export function printGroups(
  rows: readonly GanttRow[],
  settings: GanttViewSettings,
  fields?: {
    defs: readonly CustomFieldDef[];
    value: (taskId: string, key: string) => WireValue | undefined;
  }
): { rows: GanttRow[]; value: (taskId: string, key: string) => WireValue | undefined } | null {
  const group = settings.group;
  const def = group && fields ? fields.defs.find((d) => d.key === group.key) : undefined;
  if (!group || !def || !fields) return null;
  const groups = groupRows(rows, def, (id) => fields.value(id, group.key), group.dir);
  const totals = new Map<string, Record<string, WireValue>>();
  const out: GanttRow[] = [];
  for (const g of groups) {
    const head = {
      id: g.id,
      title: `${def.label}: ${g.label} (${g.rows.length})`,
      status: "todo",
      priority: "medium",
      progress: g.progress,
      dependencies: [],
      parent_id: null,
      start_date: g.span ? dayToIso(g.span.start) : null,
      end_date: g.span ? dayToIso(g.span.end) : null,
    } as unknown as Task;
    out.push({ task: head, span: g.span, progress: g.progress, depth: 0, hasChildren: true, collapsed: false, milestone: false, wbs: "" });
    const sums: Record<string, WireValue> = {};
    for (const d of fields.defs) sums[d.key] = groupTotal(d, g.rows.map((r) => fields.value(r.task.id, d.key)));
    totals.set(g.id, sums);
    for (const r of g.rows) out.push({ ...r, depth: 1 });
  }
  return {
    rows: out,
    value: (taskId, key) => (totals.has(taskId) ? (totals.get(taskId)![key] ?? null) : fields.value(taskId, key)),
  };
}

/** Highlight mode (1.37): the tasks that meet the view's conditions; null when not highlighting. */
export function printHighlights(input: {
  tasks: readonly Task[];
  settings: GanttViewSettings;
  today: number;
  fields?: {
    defs: readonly CustomFieldDef[];
    value: (taskId: string, key: string) => WireValue | undefined;
  };
}): Set<string> | null {
  const { settings, fields } = input;
  if (!settings.highlight || !fields) return null;
  const defOf = (key: string) => fields.defs.find((d) => d.key === key);
  const rules = settings.filters.filter((f) => defOf(f.key));
  if (!rules.length) return null;
  const todayIso = dayToIso(input.today);
  return new Set(
    input.tasks
      .filter((t) =>
        passesFieldFilter({ rules, match: settings.filterMatch }, (rule) =>
          fieldFilterMatches(defOf(rule.key)!, fields.value(t.id, rule.key), rule, todayIso)
        )
      )
      .map((t) => t.id)
  );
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
