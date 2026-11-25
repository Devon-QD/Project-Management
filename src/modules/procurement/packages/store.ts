import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { DEMO_PROJECT_ID } from "@/lib/demo/seed";
import { addWorkingDays } from "@/lib/working-days";
import {
  PROCUREMENT_PHASES,
  type PhaseId,
  type StepStatus,
} from "@/modules/procurement/packages/phases";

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
};

const packages: ProcurementPackage[] = [];
let seeded = false;

function blankSteps(startDate?: string): PackageStep[] {
  const start = startDate ?? new Date().toISOString().slice(0, 10);
  let cursor = start;
  const steps: PackageStep[] = [];
  for (const phase of PROCUREMENT_PHASES) {
    for (const def of phase.steps) {
      const plannedStart = cursor;
      const plannedEnd =
        def.defaultWorkingDays === 0
          ? plannedStart
          : addWorkingDays(plannedStart, def.defaultWorkingDays);
      steps.push({
        key: def.key,
        phase_id: phase.id,
        status: "not_started",
        planned_working_days: def.defaultWorkingDays,
        planned_start: plannedStart,
        planned_end: plannedEnd,
        notes: def.notes ?? "",
      });
      cursor = addWorkingDays(plannedEnd, 1);
    }
  }
  return steps;
}

export function listPackages(projectId?: string) {
  ensurePackageDemoSeed();
  return packages.filter((p) =>
    projectId ? p.project_id === projectId : true
  );
}

export function getPackage(id: string) {
  ensurePackageDemoSeed();
  return packages.find((p) => p.id === id) ?? null;
}

function insertPackage(input: {
  org_id?: string;
  project_id: string;
  title: string;
  method?: ProcurementPackage["method"];
  task_id?: string | null;
  cost_code_id?: string | null;
  start_date?: string;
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
    steps: blankSteps(input.start_date),
    created_at: now,
    updated_at: now,
  };
  packages.unshift(row);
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
}): ProcurementPackage {
  ensurePackageDemoSeed();
  return insertPackage(input);
}

export function updateStepStatus(input: {
  package_id: string;
  step_key: string;
  status: StepStatus;
  notes?: string;
}) {
  const pkg = getPackage(input.package_id);
  if (!pkg) return null;
  const step = pkg.steps.find((s) => s.key === input.step_key);
  if (!step) return null;
  step.status = input.status;
  if (input.notes !== undefined) step.notes = input.notes;
  pkg.updated_at = new Date().toISOString();
  return pkg;
}

export function phaseProgress(pkg: ProcurementPackage, phaseId: PhaseId) {
  const steps = pkg.steps.filter((s) => s.phase_id === phaseId);
  const actionable = steps.filter((s) => s.status !== "na");
  const done = actionable.filter((s) => s.status === "done").length;
  const inProgress = actionable.some((s) => s.status === "in_progress");
  const total = actionable.length || 1;
  const pct = Math.round((done / total) * 100);
  let status: StepStatus = "not_started";
  if (done === actionable.length && actionable.length > 0) status = "done";
  else if (inProgress || done > 0) status = "in_progress";
  return { done, total: actionable.length, pct, status };
}

/** Demo CHAG-01 package: TURHCL A–H tracker with Phase A partially progressed. */
export const DEMO_PACKAGE_TITLE = "Jetty structural steel package";
/** Structural works task on CHAG-01 (`ensureDemoSeed`). */
const DEMO_STRUCTURAL_TASK_ID = "00000000-0000-4000-8000-000000000522";
/** Cost code 05-100 Structural steel. */
const DEMO_STEEL_COST_CODE_ID = "00000000-0000-4000-8000-000000000603";

export function ensurePackageDemoSeed() {
  if (seeded) return;
  seeded = true;
  if (packages.some((p) => p.project_id === DEMO_PROJECT_ID)) return;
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
