"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { flushPersistence, preparePgRequest } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { createCompany } from "@/modules/directory/store";
import {
  addComplianceDoc,
  getSupplier,
  listSuppliers,
  updateScorecard,
} from "@/modules/procurement/suppliers/store";
import { commitBeforeReply } from "@/lib/persistence/request";

export async function listSuppliersAction() {
  const session = await requireSession();
  await requirePermission(session, "directory.view");
  await preparePgRequest(null, { forceReload: true });
  return listSuppliers();
}

export async function getSupplierAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.view");
  return getSupplier(id);
}

export async function createSupplierAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "directory.create");
  await preparePgRequest(null, { forceReload: true });
  const parsed = z
    .object({
      name: z.string().min(1).max(200),
      email: z.string().email().optional().or(z.literal("")),
      city: z.string().optional(),
    })
    .safeParse({
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      city: String(formData.get("city") ?? ""),
    });
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }
  const company = createCompany({
    org_id: session.org_id,
    name: parsed.data.name,
    company_type: "supplier",
    email: parsed.data.email || undefined,
    city: parsed.data.city,
  });
  const supplier = listSuppliers().find((s) => s.id === company.id) ?? {
    ...company,
    scorecard: {
      id: company.id,
      org_id: company.org_id,
      company_id: company.id,
      rating: 0,
      on_time_pct: 0,
      spend_base: 0,
      open_pos: 0,
      late_deliveries: 0,
      notes: null,
      computed_at: new Date(0).toISOString(),
    },
  };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "supplier",
    entity_id: company.id,
    entity_label: company.name,
    after_data: company,
  });
  await flushPersistence(null);
  revalidatePath("/procurement/suppliers");
  revalidatePath(`/procurement/suppliers/${company.id}`);
  return { ok: true as const, company, supplier };
}

export async function rateSupplierAction(companyId: string, rating: number) {
  const session = await requireSession();
  await requirePermission(session, "directory.edit");
  const scorecard = updateScorecard(companyId, { rating });
  if (!scorecard) return { ok: false as const, error: "not_found" };
  await logAudit({
    session,
    org_id: session.org_id,
    action: "rate",
    entity_type: "supplier",
    entity_id: companyId,
    after_data: { rating },
  });
  await commitBeforeReply(session);
  return { ok: true as const, scorecard };
}

export async function addComplianceAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "directory.edit");
  const parsed = z
    .object({
      company_id: z.string().min(1),
      doc_type: z.string().min(1),
      title: z.string().min(1),
      expiry_date: z.string().optional(),
    })
    .safeParse({
      company_id: String(formData.get("company_id") ?? ""),
      doc_type: String(formData.get("doc_type") ?? ""),
      title: String(formData.get("title") ?? ""),
      expiry_date: String(formData.get("expiry_date") ?? ""),
    });
  if (!parsed.success) return { ok: false as const, error: "Invalid" };
  const doc = addComplianceDoc({
    org_id: session.org_id,
    company_id: parsed.data.company_id,
    doc_type: parsed.data.doc_type,
    title: parsed.data.title,
    expiry_date: parsed.data.expiry_date || null,
    status: "valid",
  });
  await commitBeforeReply(session);
  return { ok: true as const, doc };
}
