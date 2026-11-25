"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { listCostCodes } from "@/modules/budget/store";
import { addCostEntry } from "@/modules/budget/cost-entries";

export async function addCostEntryAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "budget.edit");
  const parsed = z
    .object({
      project_id: z.string().min(1),
      description: z.string().min(1),
      amount: z.coerce.number().positive(),
    })
    .safeParse({
      project_id: String(formData.get("project_id") ?? ""),
      description: String(formData.get("description") ?? ""),
      amount: formData.get("amount"),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const code = listCostCodes()[0]!;
  const entry = addCostEntry({
    org_id: session.org_id,
    project_id: parsed.data.project_id,
    cost_code_id: code.id,
    amount_base: parsed.data.amount,
    description: parsed.data.description,
    entry_date: new Date().toISOString().slice(0, 10),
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
  return { ok: true as const, entry };
}
