"use server";

import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { emitEvent } from "@/lib/events/emit";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import {
  createCompany,
  createContact,
  getCompany,
  listCompanies,
  listContacts,
  type CompanyType,
} from "@/modules/directory/store";

export async function listCompaniesAction(type?: CompanyType) {
  const session = await requireSession();
  await requirePermission(session, "directory.view");
  return listCompanies(type ? { type } : undefined);
}

export async function createCompanyAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "directory.create");

  const parsed = z
    .object({
      name: z.string().min(1).max(200),
      company_type: z.enum([
        "client",
        "consultant",
        "contractor",
        "supplier",
        "other",
      ]),
      email: z.string().email().optional().or(z.literal("")),
      phone: z.string().optional(),
      city: z.string().optional(),
    })
    .safeParse({
      name: String(formData.get("name") ?? ""),
      company_type: String(formData.get("company_type") ?? "client"),
      email: String(formData.get("email") ?? ""),
      phone: String(formData.get("phone") ?? ""),
      city: String(formData.get("city") ?? ""),
    });

  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  const company = createCompany({
    org_id: session.org_id,
    name: parsed.data.name,
    company_type: parsed.data.company_type,
    email: parsed.data.email || undefined,
    phone: parsed.data.phone,
    city: parsed.data.city,
  });

  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "company",
    entity_id: company.id,
    entity_label: company.name,
    after_data: company,
  });
  await emitEvent({
    session,
    org_id: session.org_id,
    event_key: "directory.company_created",
    entity_type: "company",
    entity_id: company.id,
    payload: { name: company.name, type: company.company_type },
  });

  return { ok: true as const, company };
}

export async function getCompanyAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.view");
  const company = getCompany(id);
  if (!company) return null;
  return { company, contacts: listContacts(id) };
}

export async function createContactAction(formData: FormData) {
  const session = await requireSession();
  await requirePermission(session, "directory.create");

  const parsed = z
    .object({
      company_id: z.string().uuid(),
      full_name: z.string().min(1).max(120),
      email: z.string().email().optional().or(z.literal("")),
      phone: z.string().optional(),
      job_title: z.string().optional(),
    })
    .safeParse({
      company_id: String(formData.get("company_id") ?? ""),
      full_name: String(formData.get("full_name") ?? ""),
      email: String(formData.get("email") ?? ""),
      phone: String(formData.get("phone") ?? ""),
      job_title: String(formData.get("job_title") ?? ""),
    });

  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  const contact = createContact({
    org_id: session.org_id,
    company_id: parsed.data.company_id,
    full_name: parsed.data.full_name,
    email: parsed.data.email || undefined,
    phone: parsed.data.phone,
    job_title: parsed.data.job_title,
  });

  await logAudit({
    session,
    org_id: session.org_id,
    action: "create",
    entity_type: "contact",
    entity_id: contact.id,
    entity_label: contact.full_name,
    after_data: contact,
  });

  return { ok: true as const, contact };
}
