import { tzDateIso } from "@/lib/schedule/progress";
import {
  PROCUREMENT_PHASES,
  type PhaseDef,
  type PhaseId,
  type PhaseStepDef,
} from "@/modules/procurement/packages/phases";
import type { ProcurementPackage } from "@/modules/procurement/packages/store";
import {
  CLEAR_OVERDUE_FLAG,
  listTasks,
  updateTask,
  type Task,
} from "@/modules/tasks/store";

export type ScheduleLinkMatch = {
  id: string;
  title: string;
  reason: "link" | "name" | "wbs";
};

function norm(value: string) {
  return value
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function liveTasks(projectId: string) {
  return listTasks(projectId).filter(
    (t) => !t.deleted_at && t.status !== "cancelled"
  );
}

function isLeaf(task: Task, live: Task[]) {
  return !live.some((t) => t.parent_id === task.id);
}

function titleMatches(title: string, needle: string) {
  const t = norm(title);
  const n = norm(needle);
  if (!t || !n) return false;
  if (t === n) return true;
  if (n.length >= 6 && t.includes(n)) return true;
  if (t.length >= 6 && n.length >= 6 && n.includes(t)) return true;
  return false;
}

function stepIndex(phase: PhaseDef, key: string) {
  return phase.steps.findIndex((s) => s.key === key) + 1;
}

function wbsParts(wbs: string) {
  return wbs
    .trim()
    .toLowerCase()
    .split(/[./]/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function wbsMatchesStep(wbs: string | null | undefined, phase: PhaseDef, step: PhaseStepDef) {
  if (!wbs?.trim()) return false;
  const w = wbs.trim().toLowerCase();
  const idx = stepIndex(phase, step.key);
  if (w === step.key.toLowerCase()) return true;
  if (idx > 0 && w === `${phase.id.toLowerCase()}.${idx}`) return true;
  const parts = wbsParts(wbs);
  if (parts[parts.length - 1] === step.key.toLowerCase()) return true;
  if (
    idx > 0 &&
    parts.length >= 2 &&
    parts[parts.length - 2] === phase.id.toLowerCase() &&
    parts[parts.length - 1] === String(idx)
  ) {
    return true;
  }
  return false;
}

function wbsMatchesPhase(wbs: string | null | undefined, phase: PhaseDef) {
  if (!wbs?.trim()) return false;
  const w = wbs.trim().toLowerCase();
  const id = phase.id.toLowerCase();
  if (w === id) return true;
  if (w.startsWith(`${id}.`)) return true;
  return wbsParts(wbs).includes(id);
}

function stepNameNeedles(phase: PhaseDef, step: PhaseStepDef) {
  return [step.label, step.key.replace(/_/g, " ")];
}

function phaseNameNeedles(phase: PhaseDef) {
  return [
    phase.name,
    `phase ${phase.id}`,
    `${phase.id} ${phase.name}`,
  ];
}

function nameMatchesStep(task: Task, phase: PhaseDef, step: PhaseStepDef) {
  return stepNameNeedles(phase, step).some((n) => titleMatches(task.title, n));
}

function nameMatchesPhase(task: Task, phase: PhaseDef) {
  const title = norm(task.title);
  if (title === `phase ${phase.id.toLowerCase()}`) return true;
  if (title.startsWith(`phase ${phase.id.toLowerCase()} `)) return true;
  return phaseNameNeedles(phase).some((n) => titleMatches(task.title, n));
}

function defsForKeys(keys: string[]) {
  const out: { phase: PhaseDef; step: PhaseStepDef }[] = [];
  for (const key of keys) {
    for (const phase of PROCUREMENT_PHASES) {
      const step = phase.steps.find((s) => s.key === key);
      if (step) out.push({ phase, step });
    }
  }
  return out;
}

function reasonFor(
  task: Task,
  defs: { phase: PhaseDef; step: PhaseStepDef }[],
  includePhaseLevel: boolean
): ScheduleLinkMatch["reason"] | null {
  for (const { phase, step } of defs) {
    if (wbsMatchesStep(task.wbs_code, phase, step)) return "wbs";
    if (includePhaseLevel && wbsMatchesPhase(task.wbs_code, phase)) return "wbs";
  }
  for (const { phase, step } of defs) {
    if (nameMatchesStep(task, phase, step)) return "name";
    if (includePhaseLevel && nameMatchesPhase(task, phase)) return "name";
  }
  return null;
}

/**
 * Existing schedule tasks that correspond to procurement steps.
 * Matches package.task_id, step/phase titles, and WBS — never creates tasks.
 */
export function matchScheduleTasks(input: {
  pkg: ProcurementPackage;
  doneStepKeys: string[];
  /** Also match phase name / phase-level WBS (Mark phase complete). */
  includePhaseLevel?: boolean;
  /** If nothing matched by name/WBS, fall back to the package's linked leaf. */
  includePackageLink?: boolean;
}): ScheduleLinkMatch[] {
  const defs = defsForKeys(input.doneStepKeys);
  if (defs.length === 0) return [];
  const live = liveTasks(input.pkg.project_id);
  const hits = new Map<string, ScheduleLinkMatch>();
  const includePhaseLevel = input.includePhaseLevel === true;

  for (const task of live) {
    if (!isLeaf(task, live)) continue;
    const reason = reasonFor(task, defs, includePhaseLevel);
    if (reason) hits.set(task.id, { id: task.id, title: task.title, reason });
  }

  if (
    hits.size === 0 &&
    input.includePackageLink &&
    input.pkg.task_id
  ) {
    const linked = live.find((t) => t.id === input.pkg.task_id);
    if (linked && isLeaf(linked, live)) {
      hits.set(linked.id, {
        id: linked.id,
        title: linked.title,
        reason: "link",
      });
    }
  }

  return [...hits.values()];
}

function applyMatches(
  matches: ScheduleLinkMatch[],
  projectId: string,
  patchFor: (task: Task) => Partial<Task> | "already"
): { applied: ScheduleLinkMatch[]; skipped: string[] } {
  const applied: ScheduleLinkMatch[] = [];
  const skipped: string[] = [];
  for (const match of matches) {
    const task = liveTasks(projectId).find((t) => t.id === match.id);
    if (!task) {
      skipped.push(match.id);
      continue;
    }
    const patch = patchFor(task);
    if (patch === "already") {
      applied.push(match);
      continue;
    }
    const result = updateTask(task.id, patch);
    if (!result.ok) skipped.push(match.id);
    else applied.push(match);
  }
  return { applied, skipped };
}

/** Set matched leaves to 100% Done. Dates stay put (calendar-day span). */
export function completeMatchingScheduleTasks(input: {
  pkg: ProcurementPackage;
  doneStepKeys: string[];
  includePhaseLevel?: boolean;
  includePackageLink?: boolean;
  asOf?: string;
}): { completed: ScheduleLinkMatch[]; skipped: string[] } {
  const asOf = input.asOf ?? tzDateIso();
  const { applied, skipped } = applyMatches(
    matchScheduleTasks(input),
    input.pkg.project_id,
    (task) => {
      if (task.status === "done" && task.progress >= 100) return "already";
      const patch: Partial<Task> = {
        status: "done",
        progress: 100,
        actual_finish: task.actual_finish ?? asOf,
      };
      if (task.overdue_flag_reason) Object.assign(patch, CLEAR_OVERDUE_FLAG);
      return patch;
    }
  );
  return { completed: applied, skipped };
}

/** Set matched leaves to N/A so they show N/A and do not count as incomplete. */
export function naMatchingScheduleTasks(input: {
  pkg: ProcurementPackage;
  doneStepKeys: string[];
  includePhaseLevel?: boolean;
  includePackageLink?: boolean;
}): { applied: ScheduleLinkMatch[]; skipped: string[] } {
  return applyMatches(
    matchScheduleTasks({
      ...input,
      includePackageLink: input.includePackageLink === true,
    }),
    input.pkg.project_id,
    (task) => {
      if (task.status === "na") return "already";
      const patch: Partial<Task> = { status: "na" };
      if (task.overdue_flag_reason) Object.assign(patch, CLEAR_OVERDUE_FLAG);
      return patch;
    }
  );
}

/**
 * Undo schedule sync from Mark phase complete: Done leaves → Todo / 0%.
 * Only touches matched leaves that are currently Done (leaves N/A alone).
 */
export function reopenMatchingScheduleTasks(input: {
  pkg: ProcurementPackage;
  doneStepKeys: string[];
  includePhaseLevel?: boolean;
  includePackageLink?: boolean;
}): { reopened: ScheduleLinkMatch[]; skipped: string[] } {
  const { applied, skipped } = applyMatches(
    matchScheduleTasks({
      ...input,
      includePackageLink: input.includePackageLink === true,
    }),
    input.pkg.project_id,
    (task) => {
      if (task.status === "na" || task.status === "cancelled") return "already";
      if (task.status !== "done" && task.progress < 100) return "already";
      return {
        status: "todo" as const,
        progress: 0,
        actual_finish: null,
      };
    }
  );
  return { reopened: applied, skipped };
}

export function phaseIsComplete(pkg: ProcurementPackage, phaseId: PhaseId) {
  const steps = pkg.steps.filter((s) => s.phase_id === phaseId);
  return (
    steps.length > 0 && steps.every((s) => s.status === "done" || s.status === "na")
  );
}
