import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import {
  PROCUREMENT_PHASES,
  type PhaseId,
  type StepStatus,
} from "@/modules/procurement/packages/phases";
import { markSeeded, persistentArray, skipDemoSeed, touch } from "@/lib/persistence/state";
import {
  defaultPackageStepDates,
  phaseStepsProgress,
} from "@/modules/procurement/packages/progress";

export type PackageStep = {
  key: string;
  phase_id: PhaseId;
  status: StepStatus;
  planned_working_days: number;
  planned_start: string | null;
  planned_end: string | null;
  notes: string;
};

export type ProcurementPackage = {
  id: string;
  org_id: string;
  project_id: string;
  title: string;
  method: "ITT" | "RFP" | "RFQ" | "direct" | "other";
  status: "draft" | "active" | "awarded" | "closed" | "cancelled";
  task_id: string | null;
  cost_code_id: string | null;
  steps: PackageStep[];
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
};

const packages: ProcurementPackage[] = persistentArray<ProcurementPackage>("procurement_packages", () => []);

export type PackageStepDateInput = {
  key: string;
  planned_start?: string | null;
  planned_end?: string | null;
};

function blankSteps(
  startDate?: string,
  customDates?: PackageStepDateInput[]
): PackageStep[] {
  const start = startDate ?? new Date().toISOString().slice(0, 10);
  const chained = defaultPackageStepDates(start);
  const byKey = new Map(chained.map((s) => [s.key, s]));
  const custom = new Map((customDates ?? []).map((s) => [s.key, s]));
  const steps: PackageStep[] = [];
  for (const phase of PROCUREMENT_PHASES) {
    for (const def of phase.steps) {
      const span = byKey.get(def.key);
      const override = custom.get(def.key);
      const plannedStart =
        asIsoDay(override?.planned_start) ?? span?.planned_start ?? start;
      const plannedEnd =
        asIsoDay(override?.planned_end) ?? span?.planned_end ?? plannedStart;
      steps.push({
        key: def.key,
        phase_id: phase.id,
        status: "not_started",
        planned_working_days: def.defaultWorkingDays,
        planned_start: plannedStart,
        planned_end:
          plannedEnd < plannedStart ? plannedStart : plannedEnd,
        notes: def.notes ?? "",
      });
    }
  }
  return steps;
}

function isLivePackage(p: ProcurementPackage) {
  return !p.deleted_at;
}

export function listPackages(projectId?: string) {
  ensurePackageDemoSeed();
  return packages.filter(
    (p) => isLivePackage(p) && (projectId ? p.project_id === projectId : true)
  );
}

export function getPackage(id: string) {
  ensurePackageDemoSeed();
  return packages.find((p) => p.id === id && isLivePackage(p)) ?? null;
}

function insertPackage(input: {
  org_id?: string;
  project_id: string;
  title: string;
  method?: ProcurementPackage["method"];
  task_id?: string | null;
  cost_code_id?: string | null;
  start_date?: string;
  step_dates?: PackageStepDateInput[];
}): ProcurementPackage {
  const now = new Date().toISOString();
  const row: ProcurementPackage = {
    id: randomUUID(),
    org_id: input.org_id ?? DEMO_ORG_ID,
    project_id: input.project_id,
    title: input.title.trim(),
    method: input.method ?? "RFQ",
    status: "active",
    task_id: input.task_id ?? null,
    cost_code_id: input.cost_code_id ?? null,
    steps: blankSteps(input.start_date, input.step_dates),
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };
  packages.unshift(row);
  touch("procurement_packages");
  return row;
}

export function createPackage(input: {
  org_id?: string;
  project_id: string;
  title: string;
  method?: ProcurementPackage["method"];
  task_id?: string | null;
  cost_code_id?: string | null;
  start_date?: string;
  step_dates?: PackageStepDateInput[];
}): ProcurementPackage {
  ensurePackageDemoSeed();
  return insertPackage(input);
}

/** Soft-delete — hidden from listPackages / getPackage. */
export function deletePackage(id: string) {
  const pkg = packages.find((p) => p.id === id);
  if (!pkg || pkg.deleted_at) return null;
  const now = new Date().toISOString();
  pkg.deleted_at = now;
  pkg.updated_at = now;
  touch("procurement_packages");
  dismissLinkedNotices({
    entityType: "procurement_package",
    entityId: id,
  });
  return pkg;
}

/** Soft-delete every live package on a project (project delete cascade). */
export function deletePackagesForProject(projectId: string) {
  const removed: ProcurementPackage[] = [];
  for (const pkg of packages) {
    if (pkg.project_id !== projectId || pkg.deleted_at) continue;
    const now = new Date().toISOString();
    pkg.deleted_at = now;
    pkg.updated_at = now;
    removed.push(pkg);
  }
  if (removed.length) {
    touch("procurement_packages");
    for (const pkg of removed) {
      dismissLinkedNotices({
        entityType: "procurement_package",
        entityId: pkg.id,
      });
    }
  }
  return removed;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function asIsoDay(value: string | null | undefined): string | null {
  if (value == null) return null;
  const day = value.trim().slice(0, 10);
  return ISO_DAY.test(day) ? day : null;
}

export function updateStepStatus(input: {
  package_id: string;
  step_key: string;
  status: StepStatus;
  notes?: string;
  planned_start?: string | null;
  planned_end?: string | null;
}) {
  const pkg = getPackage(input.package_id);
  if (!pkg) return null;
  const step = pkg.steps.find((s) => s.key === input.step_key);
  if (!step) return null;
  const nextStart =
    input.planned_start !== undefined
      ? asIsoDay(input.planned_start)
      : step.planned_start;
  const nextEnd =
    input.planned_end !== undefined
      ? asIsoDay(input.planned_end)
      : step.planned_end;
  if (nextStart && nextEnd && nextEnd < nextStart) return null;
  step.status = input.status;
  if (input.notes !== undefined) step.notes = input.notes;
  if (input.planned_start !== undefined) step.planned_start = nextStart;
  if (input.planned_end !== undefined) step.planned_end = nextEnd;
  pkg.updated_at = new Date().toISOString();
  touch("procurement_packages");
  return pkg;
}

/** Persist every listed step on one package (whole-phase save). */
export function updatePhaseSteps(input: {
  package_id: string;
  steps: { key: string; status: StepStatus; notes?: string }[];
}) {
  const pkg = getPackage(input.package_id);
  if (!pkg) return null;
  let found = 0;
  for (const item of input.steps) {
    const step = pkg.steps.find((s) => s.key === item.key);
    if (!step) continue;
    step.status = item.status;
    if (item.notes !== undefined) step.notes = item.notes;
    found += 1;
  }
  if (found === 0) return null;
  pkg.updated_at = new Date().toISOString();
  touch("procurement_packages");
  return pkg;
}

/** Mark every actionable step in one phase Done (leaves N/A). */
export function completePhaseSteps(input: {
  package_id: string;
  phase_id: PhaseId;
}) {
  const pkg = getPackage(input.package_id);
  if (!pkg) return null;
  const phase = PROCUREMENT_PHASES.find((p) => p.id === input.phase_id);
  if (!phase) return null;
  const allowed = new Set(phase.steps.map((s) => s.key));
  let found = 0;
  const statuses: Record<string, StepStatus> = {};
  for (const step of pkg.steps) {
    if (!allowed.has(step.key)) continue;
    found += 1;
    if (step.status !== "na") step.status = "done";
    statuses[step.key] = step.status;
  }
  if (found === 0) return null;
  pkg.updated_at = new Date().toISOString();
  touch("procurement_packages");
  return { pkg, statuses };
}

/**
 * Undo Mark phase complete: Done → Not started (leaves N/A).
 * Does not invent prior in-progress state — single source of truth stays on step rows.
 */
export function uncompletePhaseSteps(input: {
  package_id: string;
  phase_id: PhaseId;
}) {
  const pkg = getPackage(input.package_id);
  if (!pkg) return null;
  const phase = PROCUREMENT_PHASES.find((p) => p.id === input.phase_id);
  if (!phase) return null;
  const allowed = new Set(phase.steps.map((s) => s.key));
  let found = 0;
  let reopened = 0;
  const statuses: Record<string, StepStatus> = {};
  const reopenedKeys: string[] = [];
  for (const step of pkg.steps) {
    if (!allowed.has(step.key)) continue;
    found += 1;
    if (step.status === "done") {
      step.status = "not_started";
      reopened += 1;
      reopenedKeys.push(step.key);
    }
    statuses[step.key] = step.status;
  }
  if (found === 0 || reopened === 0) return null;
  pkg.updated_at = new Date().toISOString();
  touch("procurement_packages");
  return { pkg, statuses, reopenedKeys };
}

export function phaseProgress(pkg: ProcurementPackage, phaseId: PhaseId) {
  return phaseStepsProgress(pkg.steps, phaseId);
}

/** Test / QA helper — leaves N/A steps alone. */
export function setActionableStepsStatus(
  packageId: string,
  status: StepStatus
) {
  const pkg = getPackage(packageId);
  if (!pkg) return null;
  for (const step of pkg.steps) {
    if (step.status === "na") continue;
    step.status = status;
  }
  pkg.updated_at = new Date().toISOString();
  touch("procurement_packages");
  return pkg;
}

/** Demo CHAG-01 package: TURHCL A–H tracker with Phase A partially progressed. */
export const DEMO_PACKAGE_TITLE = "Jetty structural steel package";
/** Structural works task on CHAG-01 (`ensureDemoSeed`). */
const DEMO_STRUCTURAL_TASK_ID = "00000000-0000-4000-8000-000000000522";
/** Cost code 05-100 Structural steel. */
const DEMO_STEEL_COST_CODE_ID = "00000000-0000-4000-8000-000000000603";

export function ensurePackageDemoSeed() {
  if (skipDemoSeed("demo.procurement-packages")) return;
  markSeeded("demo.procurement-packages");
  if (packages.some((p) => p.project_id === DEMO_PROJECT_ID && !p.deleted_at))
    return;
  const demo = insertPackage({
    project_id: DEMO_PROJECT_ID,
    title: DEMO_PACKAGE_TITLE,
    method: "ITT",
    start_date: "2026-01-06",
    task_id: DEMO_STRUCTURAL_TASK_ID,
    cost_code_id: DEMO_STEEL_COST_CODE_ID,
  });
  for (const key of ["a_prf", "a_funds", "a_strategy"]) {
    const s = demo.steps.find((x) => x.key === key);
    if (s) s.status = "done";
  }
  const method = demo.steps.find((x) => x.key === "a_method");
  if (method) method.status = "done";
  const tor = demo.steps.find((x) => x.key === "a_tor_boq");
  if (tor) tor.status = "in_progress";
}
