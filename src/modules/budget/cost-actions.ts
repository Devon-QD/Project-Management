"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import {
  conflictResult,
  expectedStampFromForm,
  isStaleStamp,
} from "@/lib/live/conflict";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { flushPersistence, reloadSqlCollections } from "@/lib/persistence/sync";
import { getCostCode } from "@/modules/budget/store";
import { projectForSession } from "@/modules/projects/resolve";
import {
  addCostEntry,
  deleteCostEntry,
  getCostEntry,
  updateCostEntry,
} from "@/modules/budget/cost-entries";
import { costEntryDeleteBlock } from "@/modules/budget/line-guards";

export async function addCostEntryAction(formData: FormData) {
  const session = await requireSession();
  const parsed = z
    .object({
      project_id: z.string().min(1),
      description: z.string().trim().min(1),
      amount: z.coerce.number().positive(),
      cost_code_id: z.string().min(1),
      entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
    .safeParse({
      project_id: String(formData.get("project_id") ?? ""),
      description: String(formData.get("description") ?? ""),
      amount: formData.get("amount"),
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
      entry_date: String(formData.get("entry_date") ?? "") || undefined,
    });
  if (!parsed.success) return { ok: false as const, error: "Enter a description, amount and cost code." };
  const project = projectForSession(session, parsed.data.project_id);
  if (!project) return { ok: false as const, error: "Project not found." };
  await requirePermission(session, "budget.edit", { projectId: project.id });
  const code = getCostCode(parsed.data.cost_code_id);
  if (!code) return { ok: false as const, error: "Choose a valid cost code." };
  const entry = addCostEntry({
    org_id: session.org_id,
    project_id: project.id,
    cost_code_id: code.id,
    amount_base: parsed.data.amount,
    description: parsed.data.description,
    entry_date: parsed.data.entry_date ?? new Date().toISOString().slice(0, 10),
    po_id: null,
  });
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "cost_entry",
    entity_id: entry.id,
    entity_label: entry.description,
    project_id: entry.project_id,
  });
  revalidatePath(`/projects/${entry.project_id}/cost`);
  revalidatePath(`/projects/${entry.project_id}/budget`);
  await flushPersistence(null);
  return { ok: true as const, entry };
}

export async function updateCostEntryAction(formData: FormData) {
  const session = await requireSession();
  const parsed = z
    .object({
      id: z.string().min(1),
      description: z.string().trim().min(1),
      amount: z.coerce.number().positive(),
      cost_code_id: z.string().min(1),
      entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
    .safeParse({
      id: String(formData.get("id") ?? ""),
      description: String(formData.get("description") ?? ""),
      amount: formData.get("amount"),
      cost_code_id: String(formData.get("cost_code_id") ?? ""),
      entry_date: String(formData.get("entry_date") ?? "") || undefined,
    });
  if (!parsed.success)
    return { ok: false as const, error: "Enter a description, amount and cost code." };
  await reloadSqlCollections(new Set(["cost_entries"]), { force: true });
  const existing = getCostEntry(parsed.data.id);
  if (!existing) return { ok: false as const, error: "Cost entry not found." };
  if (isStaleStamp(existing.updated_at, expectedStampFromForm(formData))) {
    return conflictResult({ entry: existing });
  }
  const project = projectForSession(session, existing.project_id);
  if (!project) return { ok: false as const, error: "Project not found." };
  await requirePermission(session, "budget.edit", { projectId: project.id });
  const linked = Boolean(existing.po_id);
  const code = getCostCode(parsed.data.cost_code_id);
  if (!code) return { ok: false as const, error: "Choose a valid cost code." };
  if (
    linked &&
    (parsed.data.amount !== existing.amount_base ||
      code.id !== existing.cost_code_id)
  ) {
    return {
      ok: false as const,
      error: costEntryDeleteBlock(existing) ?? "This cost entry is linked to a purchase order.",
    };
  }
  const entry = updateCostEntry(existing.id, {
    description: parsed.data.description,
    amount_base: linked ? existing.amount_base : parsed.data.amount,
    cost_code_id: linked ? existing.cost_code_id : code.id,
    entry_date: parsed.data.entry_date,
  });
  if (!entry) return { ok: false as const, error: "Cost entry not found." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "cost_entry",
    entity_id: entry.id,
    entity_label: entry.description,
    project_id: entry.project_id,
  });
  revalidatePath(`/projects/${entry.project_id}/cost`);
  revalidatePath(`/projects/${entry.project_id}/budget`);
  await flushPersistence(null);
  return { ok: true as const, entry };
}

export async function deleteCostEntryAction(id: string) {
  const session = await requireSession();
  const existing = getCostEntry(id);
  if (!existing) return { ok: false as const, error: "Cost entry not found." };
  const project = projectForSession(session, existing.project_id);
  if (!project) return { ok: false as const, error: "Project not found." };
  await requirePermission(session, "budget.edit", { projectId: project.id });
  const blocked = costEntryDeleteBlock(existing);
  if (blocked) return { ok: false as const, error: blocked };
  const deleted = deleteCostEntry(id);
  if (!deleted) return { ok: false as const, error: "Cost entry not found." };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "cost_entry",
    entity_id: deleted.id,
    entity_label: deleted.description,
    project_id: deleted.project_id,
  });
  revalidatePath(`/projects/${deleted.project_id}/cost`);
  revalidatePath(`/projects/${deleted.project_id}/budget`);
  await flushPersistence(null);
  return { ok: true as const, id: deleted.id };
}
