"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { ensureDemoSeed } from "@/lib/demo/seed";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listCostCodes } from "@/modules/budget/store";
import {
  createPackage,
  ensurePackageDemoSeed,
  getPackage,
  listPackages,
  phaseProgress,
  updateStepStatus,
} from "@/modules/procurement/packages/store";
import type { StepStatus } from "@/modules/procurement/packages/phases";
import { getProject } from "@/modules/projects/store";
import { listTasks } from "@/modules/tasks/store";

function boot() {
  ensureDemoSeed();
  ensurePackageDemoSeed();
}

export async function listProjectPackagesAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "procurement.view");
  boot();
  if (!getProject(projectId)) return [];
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
  await requirePermission(session, "procurement.view");
  boot();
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
  await requirePermission(session, "procurement.create");
  boot();
  if (!getProject(projectId)) return { ok: false as const, error: "No project" };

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

  const pkg = createPackage({
    project_id: projectId,
    title: parsed.data.title,
    method: parsed.data.method,
    task_id: parsed.data.task_id ?? null,
    cost_code_id: parsed.data.cost_code_id ?? null,
    start_date: parsed.data.start_date,
  });

  revalidatePath(`/projects/${projectId}/procurement`);
  return { ok: true as const, id: pkg.id };
}

export async function updatePackageStepAction(
  projectId: string,
  formData: FormData
) {
  const session = await requireSession();
  // PMs have create/approve but not always edit in the matrix — allow create.
  await requirePermission(session, "procurement.create");
  boot();

  const packageId = String(formData.get("package_id") ?? "");
  const stepKey = String(formData.get("step_key") ?? "");
  const status = String(formData.get("status") ?? "") as StepStatus;
  const notes = String(formData.get("notes") ?? "");

  if (!packageId || !stepKey) {
    return { ok: false as const, error: "Missing step" };
  }
  if (!["not_started", "in_progress", "done", "na"].includes(status)) {
    return { ok: false as const, error: "Invalid status" };
  }

  const pkg = getPackage(packageId);
  if (!pkg || pkg.project_id !== projectId) {
    return { ok: false as const, error: "Package not found" };
  }

  updateStepStatus({
    package_id: packageId,
    step_key: stepKey,
    status,
    notes: notes || undefined,
  });

  revalidatePath(`/projects/${projectId}/procurement`);
  return { ok: true as const };
}
