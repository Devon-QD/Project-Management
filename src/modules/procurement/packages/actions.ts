"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ensureDemoSeed } from "@/lib/demo/seed";
import { emitEvent } from "@/lib/events/emit";
import type { SessionPayload } from "@/lib/auth/session";
import {
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import { canManageProcurementPhase } from "@/lib/permissions/session-roles";
import { requireSession } from "@/modules/auth/actions";
import { listCostCodes } from "@/modules/budget/store";
import {
  createPackage,
  deletePackage,
  ensurePackageDemoSeed,
  getPackage,
  listPackages,
  phaseProgress,
  completePhaseSteps,
  setActionableStepsStatus,
  uncompletePhaseSteps,
  updatePhaseSteps,
  updateStepStatus,
} from "@/modules/procurement/packages/store";
import {
  projectProcurementPct,
} from "@/modules/procurement/packages/hub";
import {
  PROCUREMENT_PHASES,
  allStepDefs,
  type PhaseId,
  type StepStatus,
} from "@/modules/procurement/packages/phases";
import { procurementEnabled } from "@/modules/projects/procurement-module";
import {
  archiveProcurementHub,
  getProject,
  procurementOnSchedule,
  setProcurementOnSchedule,
  unarchiveProcurementHub,
} from "@/modules/projects/store";
import { logAudit } from "@/lib/audit/log";
import {
  conflictResult,
  expectedStampFromForm,
  isStaleStamp,
} from "@/lib/live/conflict";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { listTasks } from "@/modules/tasks/store";
import {
  completeMatchingScheduleTasks,
  naMatchingScheduleTasks,
  phaseIsComplete,
  reopenMatchingScheduleTasks,
  type ScheduleLinkMatch,
} from "@/modules/procurement/packages/schedule-link";
import { commitBeforeReply } from "@/lib/persistence/request";

const PHASE_IDS = ["A", "B", "C", "D", "E", "F", "G", "H"] as const;

const uncompletePhaseSchema = z.object({
  package_id: z.string().uuid(),
  phase_id: z.enum(PHASE_IDS),
  expected_updated_at: z.string().optional(),
});

async function boot() {
  ensureDemoSeed();
  ensurePackageDemoSeed();
  await reloadSqlCollections(new Set(["procurement_packages"]));
}

/** Phase/step state changes: Admin or Procurement Officer (dual-role OK). */
async function requireProcurementPhaseEdit(
  session: SessionPayload,
  projectId: string
) {
  await requirePermission(session, "procurement.view", { projectId });
  if (!canManageProcurementPhase(session)) {
    throw new PermissionDeniedError("procurement.phase");
  }
}

function revalidateScheduleSurfaces(projectId: string) {
  revalidateProcurement(projectId);
  revalidatePath("/projects");
  revalidatePath(`/projects/${projectId}/dashboard`);
}

async function syncScheduleStepsAndFlush(
  projectId: string,
  pkg: NonNullable<ReturnType<typeof getPackage>>,
  keys: { done: string[]; na: string[] },
  opts: { includePhaseLevel: boolean; includePackageLink: boolean }
): Promise<ScheduleLinkMatch[]> {
  await flushPersistence(null);
  if (keys.done.length === 0 && keys.na.length === 0) {
    revalidateScheduleSurfaces(projectId);
    return [];
  }
  await reloadSqlCollections(new Set(["tasks"]));
  const applied: ScheduleLinkMatch[] = [];
  if (keys.na.length > 0) {
    const allNa =
      keys.done.length === 0 &&
      pkg.steps
        .filter((s) => keys.na.includes(s.key))
        .every((s) => s.status === "na") &&
      opts.includePhaseLevel;
    applied.push(
      ...naMatchingScheduleTasks({
        pkg,
        doneStepKeys: keys.na,
        includePhaseLevel: allNa,
        includePackageLink: false,
      }).applied
    );
  }
  if (keys.done.length > 0) {
    applied.push(
      ...completeMatchingScheduleTasks({
        pkg,
        doneStepKeys: keys.done,
        includePhaseLevel: opts.includePhaseLevel,
        includePackageLink: opts.includePackageLink,
      }).completed
    );
  }
  revalidateScheduleSurfaces(projectId);
  await flushPersistence(null);
  return applied;
}

export async function listProjectPackagesAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.view", { projectId });
  await boot();
  const project = getProject(projectId);
  if (!project || !procurementEnabled(project)) return [];
  return listPackages(projectId).map((pkg) => ({
    ...pkg,
    phases: (["A", "B", "C", "D", "E", "F", "G", "H"] as const).map((id) => ({
      id,
      ...phaseProgress(pkg, id),
    })),
  }));
}

export async function getProjectProcurementMetaAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.view", { projectId });
  await boot();
  if (!getProject(projectId)) return null;
  return {
    tasks: listTasks(projectId).map((t) => ({ id: t.id, title: t.title })),
    costCodes: listCostCodes().map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
    })),
  };
}

export async function createProjectPackageAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  try {
    await requirePermission(session, "procurement.create", { projectId });
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to create packages.",
    };
  }
  await boot();
  const project = getProject(projectId);
  if (!project) return { ok: false as const, error: "No project" };
  if (!procurementEnabled(project)) {
    return {
      ok: false as const,
      error: "Turn on the procurement module first.",
    };
  }

  const parsed = z
    .object({
      title: z.string().trim().min(2),
      method: z.enum(["ITT", "RFP", "RFQ", "direct", "other"]).default("RFQ"),
      task_id: z.string().optional(),
      cost_code_id: z.string().optional(),
      start_date: z.string().optional(),
    })
    .safeParse({
      title: formData.get("title"),
      method: formData.get("method") || "RFQ",
      task_id: String(formData.get("task_id") ?? "") || undefined,
      cost_code_id: String(formData.get("cost_code_id") ?? "") || undefined,
      start_date: String(formData.get("start_date") ?? "") || undefined,
    });

  if (!parsed.success) {
    return { ok: false as const, error: "Enter a package title." };
  }

  const startRaw = parsed.data.start_date?.trim() ?? "";
  const startDay = startRaw ? startRaw.slice(0, 10) : undefined;
  if (startDay && !/^\d{4}-\d{2}-\d{2}$/.test(startDay)) {
    return { ok: false as const, error: "Enter a start date as YYYY-MM-DD." };
  }
  const stepDates = readCreateStepDates(formData);
  if (!stepDates.ok) return stepDates;

  const pkg = createPackage({
    project_id: projectId,
    title: parsed.data.title,
    method: parsed.data.method,
    task_id: parsed.data.task_id ?? null,
    cost_code_id: parsed.data.cost_code_id ?? null,
    start_date: startDay,
    step_dates: stepDates.steps,
  });

  revalidateProcurement(projectId);
  await flushPersistence(null);
  return { ok: true as const, id: pkg.id };
}

export async function deleteProjectPackageAction(
  projectId: string,
  packageId: string
) {
  const session = await requireSession();
  try {
    await requirePermission(session, "procurement.create", { projectId });
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to delete packages.",
    };
  }
  await boot();
  const project = getProject(projectId);
  if (!project) return { ok: false as const, error: "No project" };
  if (!procurementEnabled(project)) {
    return {
      ok: false as const,
      error: "Turn on the procurement module first.",
    };
  }
  const pkg = getPackage(packageId);
  if (!pkg || pkg.project_id !== projectId) {
    return { ok: false as const, error: "Package not found" };
  }
  const before = { ...pkg, deleted_at: pkg.deleted_at };
  const deleted = deletePackage(packageId);
  if (!deleted) return { ok: false as const, error: "Package not found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "procurement_package",
    entity_id: pkg.id,
    entity_label: pkg.title,
    project_id: projectId,
    before_data: before,
    after_data: deleted,
    changed_fields: ["deleted_at"],
  });
  revalidateProcurement(projectId);
  await flushPersistence(null);
  return { ok: true as const, id: pkg.id };
}

const STEP_STATUSES: StepStatus[] = ["not_started", "in_progress", "done", "na"];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function readOptionalDay(
  formData: FormData,
  key: string
):
  | { ok: true; value?: string | null }
  | { ok: false; error: string } {
  if (!formData.has(key)) return { ok: true };
  const raw = String(formData.get(key) ?? "").trim();
  if (!raw) return { ok: true, value: null };
  const day = raw.slice(0, 10);
  if (!ISO_DAY.test(day)) {
    return { ok: false as const, error: "Enter dates as YYYY-MM-DD." };
  }
  return { ok: true, value: day };
}

function readCreateStepDates(formData: FormData):
  | {
      ok: true;
      steps?: { key: string; planned_start: string; planned_end: string }[];
    }
  | { ok: false; error: string } {
  const steps: { key: string; planned_start: string; planned_end: string }[] =
    [];
  for (const def of allStepDefs()) {
    const startKey = `step_start:${def.key}`;
    const endKey = `step_end:${def.key}`;
    if (!formData.has(startKey) && !formData.has(endKey)) continue;
    const start = readOptionalDay(formData, startKey);
    if (!start.ok) return start;
    const end = readOptionalDay(formData, endKey);
    if (!end.ok) return end;
    const planned_start = start.value ?? end.value ?? null;
    const planned_end = end.value ?? start.value ?? null;
    if (!planned_start || !planned_end) continue;
    if (planned_end < planned_start) {
      return {
        ok: false as const,
        error: "Finish must be on or after start.",
      };
    }
    steps.push({
      key: def.key,
      planned_start,
      planned_end,
    });
  }
  return { ok: true, steps: steps.length ? steps : undefined };
}

function readStepDates(formData: FormData):
  | {
      ok: true;
      planned_start?: string | null;
      planned_end?: string | null;
    }
  | { ok: false; error: string } {
  const start = readOptionalDay(formData, "planned_start");
  if (!start.ok) return start;
  const end = readOptionalDay(formData, "planned_end");
  if (!end.ok) return end;
  if (
    start.value &&
    end.value &&
    end.value < start.value
  ) {
    return {
      ok: false as const,
      error: "Finish must be on or after start.",
    };
  }
  return {
    ok: true,
    planned_start: start.value,
    planned_end: end.value,
  };
}

function revalidateProcurement(projectId: string) {
  revalidatePath(`/projects/${projectId}`, "layout");
  revalidatePath(`/projects/${projectId}/procurement`);
  revalidatePath(`/projects/${projectId}/schedule`);
  revalidatePath(`/projects/${projectId}/reports`);
  revalidatePath("/procurement");
}

export async function updatePackageStepAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  try {
    await requireProcurementPhaseEdit(session, projectId);
  } catch {
    return {
      ok: false as const,
      error:
        "Only Procurement Officers (or Admin) can change procurement phase steps.",
    };
  }
  await boot();
  await reloadSqlCollections(new Set(["procurement_packages"]), {
    force: true,
  });

  const packageId = String(formData.get("package_id") ?? "");
  const stepKey = String(formData.get("step_key") ?? "");
  const status = String(formData.get("status") ?? "") as StepStatus;
  const notes = formData.get("notes");
  const dates = readStepDates(formData);
  if (!dates.ok) return dates;

  if (!packageId || !stepKey) {
    return { ok: false as const, error: "Missing step" };
  }
  if (!STEP_STATUSES.includes(status)) {
    return { ok: false as const, error: "Invalid status" };
  }

  const pkg = getPackage(packageId);
  if (!pkg || pkg.project_id !== projectId) {
    return { ok: false as const, error: "Package not found" };
  }
  if (isStaleStamp(pkg.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ package: pkg });
  }
  const existing = pkg.steps.find((s) => s.key === stepKey);
  if (!existing) return { ok: false as const, error: "Step not found" };

  const nextStart =
    dates.planned_start !== undefined
      ? dates.planned_start
      : existing.planned_start;
  const nextEnd =
    dates.planned_end !== undefined ? dates.planned_end : existing.planned_end;
  if (nextStart && nextEnd && nextEnd < nextStart) {
    return {
      ok: false as const,
      error: "Finish must be on or after start.",
    };
  }

  const updated = updateStepStatus({
    package_id: packageId,
    step_key: stepKey,
    status,
    notes: typeof notes === "string" ? notes : undefined,
    planned_start: dates.planned_start,
    planned_end: dates.planned_end,
  });
  if (!updated) return { ok: false as const, error: "Step not found" };

  let schedule: ScheduleLinkMatch[] = [];
  if (status === "done" || status === "na") {
    const phaseId =
      updated.steps.find((s) => s.key === stepKey)?.phase_id ?? "A";
    const complete = phaseIsComplete(updated, phaseId);
    schedule = await syncScheduleStepsAndFlush(
      projectId,
      updated,
      {
        done: status === "done" ? [stepKey] : [],
        na: status === "na" ? [stepKey] : [],
      },
      {
        includePhaseLevel: complete && status === "done",
        includePackageLink: complete && status === "done",
      }
    );
  } else {
    revalidateScheduleSurfaces(projectId);
    await flushPersistence(null);
  }

  return { ok: true as const, status, schedule };
}

export async function updatePackagePhaseAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  try {
    await requireProcurementPhaseEdit(session, projectId);
  } catch {
    return {
      ok: false as const,
      error:
        "Only Procurement Officers (or Admin) can change procurement phase steps.",
    };
  }
  await boot();

  const packageId = String(formData.get("package_id") ?? "");
  const phaseId = String(formData.get("phase_id") ?? "") as PhaseId;
  if (!packageId || !phaseId) {
    return { ok: false as const, error: "Missing phase" };
  }
  const phase = PROCUREMENT_PHASES.find((p) => p.id === phaseId);
  if (!phase) return { ok: false as const, error: "Unknown phase" };

  const pkg = getPackage(packageId);
  if (!pkg || pkg.project_id !== projectId) {
    return { ok: false as const, error: "Package not found" };
  }
  if (isStaleStamp(pkg.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ package: pkg });
  }

  const allowed = new Set(phase.steps.map((s) => s.key));
  const steps: { key: string; status: StepStatus }[] = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("status:")) continue;
    const stepKey = key.slice("status:".length);
    if (!allowed.has(stepKey)) {
      return { ok: false as const, error: "Step not in this phase" };
    }
    const status = String(value) as StepStatus;
    if (!STEP_STATUSES.includes(status)) {
      return { ok: false as const, error: "Invalid status" };
    }
    steps.push({ key: stepKey, status });
  }
  if (steps.length === 0) {
    return { ok: false as const, error: "No steps to save" };
  }

  const updated = updatePhaseSteps({ package_id: packageId, steps });
  if (!updated) return { ok: false as const, error: "Step not found" };

  const doneKeys = steps.filter((s) => s.status === "done").map((s) => s.key);
  const naKeys = steps.filter((s) => s.status === "na").map((s) => s.key);
  const complete = phaseIsComplete(updated, phaseId);
  const schedule = await syncScheduleStepsAndFlush(
    projectId,
    updated,
    { done: doneKeys, na: naKeys },
    {
      includePhaseLevel: complete,
      includePackageLink: complete,
    }
  );
  return {
    ok: true as const,
    phaseId,
    statuses: Object.fromEntries(steps.map((s) => [s.key, s.status])),
    schedule,
  };
}

export async function completePackagePhaseAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  try {
    await requireProcurementPhaseEdit(session, projectId);
  } catch {
    return {
      ok: false as const,
      error:
        "Only Procurement Officers (or Admin) can mark procurement phases complete.",
    };
  }
  await boot();

  const packageId = String(formData.get("package_id") ?? "");
  const phaseId = String(formData.get("phase_id") ?? "") as PhaseId;
  const phase = PROCUREMENT_PHASES.find((p) => p.id === phaseId);
  if (!packageId || !phase) {
    return { ok: false as const, error: "Unknown phase" };
  }

  const pkg = getPackage(packageId);
  if (!pkg || pkg.project_id !== projectId) {
    return { ok: false as const, error: "Package not found" };
  }
  if (isStaleStamp(pkg.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ package: pkg });
  }

  const updated = completePhaseSteps({
    package_id: packageId,
    phase_id: phaseId,
  });
  if (!updated) return { ok: false as const, error: "Step not found" };

  const doneKeys = Object.entries(updated.statuses)
    .filter(([, status]) => status === "done")
    .map(([key]) => key);
  const naKeys = Object.entries(updated.statuses)
    .filter(([, status]) => status === "na")
    .map(([key]) => key);
  const schedule = await syncScheduleStepsAndFlush(
    projectId,
    updated.pkg,
    { done: doneKeys, na: naKeys },
    { includePhaseLevel: true, includePackageLink: true }
  );
  return {
    ok: true as const,
    phaseId,
    statuses: updated.statuses,
    schedule,
  };
}

/**
 * Undo accidental Mark phase complete.
 * Permission: same as mark complete (Admin or Procurement Officer, dual-role OK).
 */
export async function uncompletePackagePhaseAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  try {
    await requireProcurementPhaseEdit(session, projectId);
  } catch {
    return {
      ok: false as const,
      error:
        "Only Procurement Officers (or Admin) can unmark procurement phases.",
    };
  }
  await boot();

  const expectedRaw = formData.get("expected_updated_at");
  const parsed = uncompletePhaseSchema.safeParse({
    package_id: String(formData.get("package_id") ?? ""),
    phase_id: String(formData.get("phase_id") ?? ""),
    expected_updated_at:
      typeof expectedRaw === "string" && expectedRaw.trim()
        ? expectedRaw.trim()
        : undefined,
  });
  if (!parsed.success) {
    return { ok: false as const, error: "Unknown phase" };
  }

  const { package_id: packageId, phase_id: phaseId } = parsed.data;
  const pkg = getPackage(packageId);
  if (!pkg || pkg.project_id !== projectId) {
    return { ok: false as const, error: "Package not found" };
  }
  if (
    isStaleStamp(
      pkg.updated_at,
      parsed.data.expected_updated_at ?? expectedStampFromForm(formData)
    )
  ) {
    return conflictResult({ package: pkg });
  }

  const updated = uncompletePhaseSteps({
    package_id: packageId,
    phase_id: phaseId,
  });
  if (!updated) {
    return {
      ok: false as const,
      error: "Phase has no completed steps to undo.",
    };
  }

  await flushPersistence(null);
  await reloadSqlCollections(new Set(["tasks"]));
  const schedule = reopenMatchingScheduleTasks({
    pkg: updated.pkg,
    doneStepKeys: updated.reopenedKeys,
    includePhaseLevel: true,
    includePackageLink: true,
  }).reopened;
  revalidateScheduleSurfaces(projectId);
  await flushPersistence(null);

  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "procurement.package_phase_uncompleted",
    entity_type: "procurement_package",
    entity_id: packageId,
    project_id: projectId,
    payload: {
      phase_id: phaseId,
      reopened_keys: updated.reopenedKeys,
      schedule_task_ids: schedule.map((s) => s.id),
    },
  });

  return {
    ok: true as const,
    phaseId,
    statuses: updated.statuses,
    schedule,
  };
}

export async function setProcurementOnScheduleAction(
  projectId: string,
  enabled: boolean
) {
  const session = await requireSession();
  try {
    await requirePermission(session, "procurement.create", { projectId });
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to change project procurement settings.",
    };
  }
  await boot();
  if (!getProject(projectId)) {
    return { ok: false as const, error: "No project" };
  }
  setProcurementOnSchedule(projectId, enabled);
  revalidateProcurement(projectId);
  await commitBeforeReply(session);
  return { ok: true as const, enabled };
}

export async function getProcurementScheduleFlagAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.view", { projectId });
  await boot();
  const project = getProject(projectId);
  if (!project) return { onSchedule: false };
  return { onSchedule: procurementOnSchedule(project) };
}

export async function completeAllPackageStepsAction(
  projectId: string,
  packageId: string
) {
  const session = await requireSession();
  try {
    await requireProcurementPhaseEdit(session, projectId);
  } catch {
    return {
      ok: false as const,
      error:
        "Only Procurement Officers (or Admin) can change procurement phase steps.",
    };
  }
  await boot();
  const pkg = getPackage(packageId);
  if (!pkg || pkg.project_id !== projectId) {
    return { ok: false as const, error: "Package not found" };
  }
  const done = setActionableStepsStatus(packageId, "done");
  if (!done) return { ok: false as const, error: "Package not found" };
  const schedule = await syncScheduleStepsAndFlush(
    projectId,
    done,
    {
      done: done.steps.filter((s) => s.status === "done").map((s) => s.key),
      na: done.steps.filter((s) => s.status === "na").map((s) => s.key),
    },
    { includePhaseLevel: true, includePackageLink: true }
  );
  return { ok: true as const, schedule };
}

export async function archiveProcurementHubAction(projectId: string) {
  const session = await requireSession();
  try {
    await requirePermission(session, "projects.edit", { projectId: projectId });
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to archive this project.",
    };
  }
  await boot();
  const project = getProject(projectId);
  if (!project) return { ok: false as const, error: "No project" };
  if (!procurementEnabled(project)) {
    return { ok: false as const, error: "Turn on the procurement module first." };
  }
  const pkgs = listPackages(projectId);
  if (pkgs.length === 0) {
    return { ok: false as const, error: "No packages to archive." };
  }
  if (projectProcurementPct(pkgs) < 100) {
    return {
      ok: false as const,
      error: "Finish remaining steps before archiving.",
    };
  }
  const before = { ...project };
  const archived = archiveProcurementHub(projectId);
  if (!archived) return { ok: false as const, error: "No project" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "archive",
    entity_type: "project",
    entity_id: project.id,
    entity_label: project.name,
    project_id: project.id,
    before_data: before,
    after_data: archived,
    changed_fields: ["procurement_hub_archived_at"],
  });
  revalidateProcurement(projectId);
  await commitBeforeReply(session);
  return { ok: true as const, projectId };
}

export async function unarchiveProcurementHubAction(projectId: string) {
  const session = await requireSession();
  try {
    await requirePermission(session, "projects.edit", { projectId: projectId });
  } catch {
    return {
      ok: false as const,
      error: "You don't have permission to unarchive this project.",
    };
  }
  await boot();
  const project = getProject(projectId);
  if (!project) return { ok: false as const, error: "No project" };
  const before = { ...project };
  const restored = unarchiveProcurementHub(projectId);
  if (!restored) return { ok: false as const, error: "No project" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "unarchive",
    entity_type: "project",
    entity_id: project.id,
    entity_label: project.name,
    project_id: project.id,
    before_data: before,
    after_data: restored,
    changed_fields: ["procurement_hub_archived_at"],
  });
  revalidateProcurement(projectId);
  await commitBeforeReply(session);
  return { ok: true as const, projectId };
}
