/**
 * Standard reports (1.39), as Microsoft Project's built-in reports: each is
 * a ready-made Gantt view (filter, columns, sort, group) that opens on the
 * Gantt and prints like any saved view. Pure: the Gantt, print and tests
 * share it.
 */
import { defaultViewSettings, sameViewSettings, type GanttViewSettings } from "@/modules/schedule/view-settings";

export type ReportPreset = {
  id: string;
  name: string;
  /** What it answers, for the menu and the printout. */
  description: string;
  /** What it sets; the rest of the view (zoom, window, links) stays as it is. */
  settings: Pick<GanttViewSettings, "filter" | "fields" | "filters" | "filterMatch" | "highlight" | "sort" | "group">;
};

const none = { filter: null, filters: [], filterMatch: "all" as const, highlight: false, sort: null, group: null };

export const REPORT_PRESETS: readonly ReportPreset[] = [
  {
    id: "critical",
    name: "Critical tasks",
    description: "Tasks on the critical path, with their float and links",
    settings: {
      ...none,
      fields: ["@total_slack", "@free_slack", "@predecessors", "@successors", "@resource_names"],
      filters: [{ key: "@critical", op: "eq", value: "Yes" }],
      sort: { key: "@total_slack", dir: "asc" },
    },
  },
  {
    id: "milestones",
    name: "Milestones",
    description: "Every milestone against its baseline and deadline",
    settings: {
      ...none,
      fields: ["@baseline_finish", "@finish_variance", "@total_slack"],
      filters: [{ key: "@milestone", op: "eq", value: "Yes" }],
    },
  },
  {
    id: "slipping",
    name: "Slipping tasks",
    description: "Tasks finishing later than the baseline, the worst first",
    settings: {
      ...none,
      fields: ["@baseline_finish", "@finish_variance", "@total_slack", "@resource_names"],
      filters: [
        { key: "@finish_variance", op: "gt", value: "0" },
        { key: "@summary", op: "eq", value: "No" },
      ],
      sort: { key: "@finish_variance", dir: "desc" },
    },
  },
  {
    id: "late",
    name: "Late tasks",
    description: "Tasks that should have finished by today and are not complete",
    settings: {
      ...none,
      fields: ["@finish_variance", "@total_slack", "@resource_names"],
      filters: [
        { key: "@finish", op: "lt", value: "today" },
        { key: "@percent", op: "lt", value: "100" },
        { key: "@summary", op: "eq", value: "No" },
      ],
    },
  },
  {
    id: "upcoming",
    name: "Starting soon",
    description: "Tasks starting or under way in the next two weeks",
    settings: { ...none, filter: "next2w", fields: ["@predecessors", "@resource_names", "@work"] },
  },
  {
    id: "cost",
    name: "Cost overview",
    description: "Cost against the baseline, by task, with the variance",
    settings: { ...none, fields: ["@cost", "@baseline_cost", "@cost_variance", "@work", "@baseline_work"] },
  },
  {
    id: "resources",
    name: "Work by resource",
    description: "Tasks grouped by who does them, with work and cost per resource",
    settings: {
      ...none,
      fields: ["@work", "@cost", "@resource_names"],
      group: { key: "@resource_names", dir: "asc" },
    },
  },
];

export function reportPreset(id: string | null | undefined): ReportPreset | null {
  return REPORT_PRESETS.find((r) => r.id === id) ?? null;
}

/** The Gantt view a report opens: the report's filter, columns, sort and group on top of the view now. */
export function reportViewSettings(preset: ReportPreset, current: GanttViewSettings = defaultViewSettings()): GanttViewSettings {
  return { ...current, ...preset.settings, fields: [...preset.settings.fields], filters: preset.settings.filters.map((f) => ({ ...f })) };
}

/**
 * Print route for a saved view, or for the settings on screen now. A
 * standard report ("report:critical", 1.39) prints the settings on screen
 * under the report's name.
 */
export function schedulePrintHref(
  projectId: string,
  activeViewId: string | null,
  settings: GanttViewSettings
) {
  const base = `/projects/${projectId}/schedule/print`;
  const screen = `s=${encodeURIComponent(JSON.stringify(settings))}`;
  if (activeViewId?.startsWith("report:")) return `${base}?view=${encodeURIComponent(activeViewId)}&${screen}`;
  if (activeViewId) return `${base}?view=${encodeURIComponent(activeViewId)}`;
  return `${base}?${screen}`;
}

/** The standard report the Gantt shows now: its filter, columns, sort and group are on screen as it sets them. */
export function activeReportOf(settings: GanttViewSettings): ReportPreset | null {
  return REPORT_PRESETS.find((r) => sameViewSettings(reportViewSettings(r, settings), settings)) ?? null;
}
