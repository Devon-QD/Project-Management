/**
 * Custom fields in the generated project report (1.22): project field
 * values, and for each task field with a formula or indicators, how many
 * tasks show each icon and which tasks show the first rule's icon (the one
 * that flags trouble). Values are worked out when the report is built and
 * frozen in the run like the rest of the report.
 */
import { isFormula, scopeOf } from "@/lib/formula/fields";
import { ICON_LABEL, parseIndicators, type IndicatorIcon } from "@/lib/formula/indicators";
import { computeProjectFieldValues, computeTaskFieldValues } from "@/modules/custom-fields/compute";
import { fieldCellView } from "@/modules/custom-fields/display";
import { listFieldDefs, normalizeDef } from "@/modules/custom-fields/store";
import type { Project } from "@/modules/projects/store";
import type { CustomFieldsSnap } from "@/modules/reports/types";
import type { Task } from "@/modules/tasks/store";

/** Most flagged tasks listed under one field. */
const FLAGGED_MAX = 12;

export function customFieldsSnap(input: {
  project: Project;
  tasks: readonly Task[];
  today: string;
  contractDeadlines?: Readonly<Record<string, string>>;
}): CustomFieldsSnap | undefined {
  const defs = listFieldDefs().map(normalizeDef);
  const projectDefs = defs.filter((d) => scopeOf(d) === "project");
  const taskDefs = defs.filter((d) => scopeOf(d) === "task");
  const shownTaskDefs = taskDefs.filter((d) => isFormula(d) || d.indicators);
  const { project, tasks, today } = input;

  const project_: CustomFieldsSnap["project"] = [];
  if (projectDefs.length) {
    const values = computeProjectFieldValues([project], () => tasks, { defs: projectDefs, today })[project.id] ?? {};
    for (const d of projectDefs) {
      const view = fieldCellView(d, values[d.key], today);
      if (!view.text && !view.icon) continue;
      project_.push({
        label: d.label,
        formula: d.formula ?? null,
        value: { text: view.showText ? view.text : "", icon: view.icon, error: view.error },
      });
    }
  }

  const task_: CustomFieldsSnap["task"] = [];
  if (shownTaskDefs.length && tasks.length) {
    const cols = computeTaskFieldValues(project.id, tasks, {
      defs: taskDefs,
      today,
      contractDeadlines: input.contractDeadlines,
      keys: shownTaskDefs.map((d) => d.key),
    });
    const parents = new Set(tasks.map((t) => t.parent_id).filter(Boolean));
    for (const d of shownTaskDefs) {
      const col = cols.values[d.key] ?? [];
      const counts = new Map<IndicatorIcon, number>();
      const firstIcon = parseIndicators(d.indicators)?.rules[0]?.icon ?? null;
      const flagged: { wbs: string | null; title: string; text: string }[] = [];
      let flaggedCount = 0;
      let errors = 0;
      let withValue = 0;
      cols.ids.forEach((_, i) => {
        const t = tasks[i]!;
        // Count work tasks; summary rows repeat or roll up their children.
        if (parents.has(t.id)) return;
        const view = fieldCellView(d, col[i], today);
        if (view.error) {
          errors++;
          return;
        }
        if (view.text || view.icon) withValue++;
        if (!view.icon) return;
        counts.set(view.icon, (counts.get(view.icon) ?? 0) + 1);
        if (view.icon === firstIcon) {
          flaggedCount++;
          if (flagged.length < FLAGGED_MAX) flagged.push({ wbs: t.wbs_code ?? null, title: t.title, text: view.text });
        }
      });
      if (!withValue && !errors) continue;
      task_.push({
        label: d.label,
        formula: d.formula ?? null,
        icons: [...counts.entries()].map(([icon, count]) => ({ icon, label: ICON_LABEL[icon], count })),
        errors,
        withValue,
        flagged: firstIcon && flaggedCount ? { icon: firstIcon, tasks: flagged, more: flaggedCount - flagged.length } : null,
      });
    }
  }

  if (!project_.length && !task_.length) return undefined;
  return { project: project_, task: task_ };
}
