"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  createCostCode,
  listBudgetLines,
  listCostCodes,
  projectBudgetTotals,
  upsertBudgetLine,
} from "@/modules/budget/store";

export async function listCostCodesAction() {
  const session = await requireSession();
  await requirePermission(session, "budget.view");
  return listCostCodes();
}

export async function createCostCodeAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "budget.manage");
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
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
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
  return { ok: true as const, row };
}

export async function getProjectBudgetAction(projectId: string) {
  const session = await requireSession();
  await requirePermission(session, "budget.view");
  return {
    lines: listBudgetLines(projectId),
    totals: projectBudgetTotals(projectId),
    codes: listCostCodes(),
  };
}

export async function upsertBudgetLineAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "budget.edit");
  const parsed = z
    .object({
      project_id: z.string().min(1),
      cost_code_id: z.string().min(1),
      amount: z.coerce.number().nonnegative(),
    })
    .safeParse({
      project_id: String(formData.get("project_id") ?? ""),
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
      amount: formData.get("amount"),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const line = upsertBudgetLine({
    org_id: session.org_id,
    project_id: parsed.data.project_id,
    cost_code_id: parsed.data.cost_code_id,
    original_amount_base: parsed.data.amount,
    revised_amount_base: parsed.data.amount,
  });
  return { ok: true as const, line };
}
