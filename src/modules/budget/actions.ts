"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import {
  PermissionDeniedError,
  requirePermission,
} from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { COST_CODE_MANAGE_PERMISSION } from "@/modules/budget/can-manage-cost-codes";
import {
  conflictResult,
  isStaleStamp,
} from "@/lib/live/conflict";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { listCostEntries, setForecast } from "@/modules/budget/cost-entries";
import { budgetLineDeleteBlockById } from "@/modules/budget/line-guards";
import {
  createCostCode,
  deleteBudgetLine,
  budgetLineRows,
  getBudgetLine,
  getCostCode,
  listCostCodes,
  setBudgetLineForecast,
  upsertBudgetLine,
} from "@/modules/budget/store";
import { projectLedger } from "@/modules/budget/ledger";
import { projectForSession } from "@/modules/projects/resolve";
import { commitBeforeReply } from "@/lib/persistence/request";

export async function listCostCodesAction() {
  const session = await requireSession();
  await requirePermission(session, "budget.view");
  return listCostCodes();
}

export async function createCostCodeAction(formData: FormData) {
  const session = await requireSession();
  try {
    await requirePermission(session, COST_CODE_MANAGE_PERMISSION);
  } catch (e) {
    if (e instanceof PermissionDeniedError) {
      return {
        ok: false as const,
        error: "You don't have permission to add cost codes.",
      };
    }
    throw e;
  }
  const parsed = z
    .object({
      code: z.string().min(1).max(40),
      name: z.string().min(1).max(120),
      category: z.string().optional(),
    })
    .safeParse({
      code: String(formData.get("code") ?? ""),
      name: String(formData.get("name") ?? ""),
      category: String(formData.get("category") ?? ""),
    });
  if (!parsed.success) {
    return { ok: false as const, error: "Enter a code and a name." };
  }
  const row = createCostCode({
    org_id: session.org_id,
    ...parsed.data,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "cost_code",
    entity_id: row.id,
    entity_label: row.code,
  });
  await commitBeforeReply(session);
  return { ok: true as const, row };
}

export async function getProjectBudgetAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "budget.view", { projectId });
  const ledger = projectLedger(projectId);
  return {
    lines: ledger.lines,
    totals: ledger.totals,
    warnings: ledger.warnings,
    codes: listCostCodes(),
  };
}

export async function upsertBudgetLineAction(formData: FormData) {
  const session = await requireSession();
  const parsed = z
    .object({
      project_id: z.string().min(1),
      cost_code_id: z.string().min(1),
      amount: z.coerce.number().nonnegative(),
      expected_updated_at: z.string().optional(),
    })
    .safeParse({
      project_id: String(formData.get("project_id") ?? ""),
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
      amount: formData.get("amount"),
      expected_updated_at: String(formData.get("expected_updated_at") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const project = projectForSession(session, parsed.data.project_id);
  const code = getCostCode(parsed.data.cost_code_id);
  if (!project || !code) return { ok: false as const, error: "Choose a valid project and cost code." };
  await requirePermission(session, "budget.edit", { projectId: project.id });
  await reloadSqlCollections(new Set(["budget_lines"]), { force: true });
  const existing = budgetLineRows(project.id).find((l) => l.cost_code_id === code.id);
  if (isStaleStamp(existing?.updated_at, parsed.data.expected_updated_at)) {
    return conflictResult({ line: existing });
  }
  // revised_amount_base is left to the store so approved change-order deltas survive.
  // Committed/actual are derived from POs and cost entries — upsert never writes them.
  const line = upsertBudgetLine({
    org_id: session.org_id,
    project_id: project.id,
    cost_code_id: code.id,
    original_amount_base: parsed.data.amount,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "budget_line",
    entity_id: line.id,
    entity_label: code.code,
    project_id: project.id,
    after_data: { original_amount_base: parsed.data.amount },
    changed_fields: ["original_amount_base"],
  });
  revalidatePath(`/projects/${project.id}/budget`);
  await commitBeforeReply(session);
  return { ok: true as const, line };
}

export async function setForecastAction(formData: FormData) {
  const session = await requireSession();
  const parsed = z
    .object({
      project_id: z.string().min(1),
      cost_code_id: z.string().min(1),
      amount: z.coerce.number().nonnegative(),
      expected_updated_at: z.string().optional(),
    })
    .safeParse({
      project_id: String(formData.get("project_id") ?? ""),
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
      amount: formData.get("amount"),
      expected_updated_at: String(formData.get("expected_updated_at") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const project = projectForSession(session, parsed.data.project_id);
  const code = getCostCode(parsed.data.cost_code_id);
  if (!project || !code) return { ok: false as const, error: "Choose a valid project and cost code." };
  await requirePermission(session, "budget.edit", { projectId: project.id });
  await reloadSqlCollections(new Set(["budget_lines", "forecast_lines"]), {
    force: true,
  });
  const existing = budgetLineRows(project.id).find((l) => l.cost_code_id === code.id);
  if (isStaleStamp(existing?.updated_at, parsed.data.expected_updated_at)) {
    return conflictResult({ line: existing });
  }
  const actual = listCostEntries(project.id)
    .filter((e) => e.cost_code_id === code.id)
    .reduce((s, e) => s + e.amount_base, 0);
  const forecastBase = Math.max(parsed.data.amount, actual);
  const row = setForecast({
    project_id: project.id,
    cost_code_id: code.id,
    forecast_base: forecastBase,
  });
  setBudgetLineForecast(project.id, code.id, forecastBase);
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "forecast_line",
    entity_id: row.id,
    entity_label: code.code,
    project_id: project.id,
    after_data: { forecast_base: forecastBase },
    changed_fields: ["forecast_base"],
  });
  revalidatePath(`/projects/${project.id}/budget`);
  await commitBeforeReply(session);
  return { ok: true as const, line: row };
}

export async function deleteBudgetLineAction(lineId: string) {
  const session = await requireSession();
  const line = getBudgetLine(lineId);
  if (!line) return { ok: false as const, error: "Budget line not found." };
  const project = projectForSession(session, line.project_id);
  if (!project) return { ok: false as const, error: "Project not found." };
  try {
    await requirePermission(session, "budget.delete", { projectId: project.id });
  } catch {
    await requirePermission(session, "budget.edit", { projectId: project.id });
  }
  const blocked = budgetLineDeleteBlockById(lineId);
  if (blocked) return { ok: false as const, error: blocked };
  const deleted = deleteBudgetLine(lineId);
  if (!deleted) return { ok: false as const, error: "Budget line not found." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "budget_line",
    entity_id: deleted.id,
    entity_label: getCostCode(deleted.cost_code_id)?.code ?? deleted.id,
    project_id: deleted.project_id,
  });
  revalidatePath(`/projects/${project.id}/budget`);
  await flushPersistence(null);
  return { ok: true as const, id: deleted.id };
}
