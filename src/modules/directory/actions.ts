"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { logAudit } from "@/lib/audit/log";
import { listLocalUsers } from "@/lib/auth/local-users";
import { emitEvent } from "@/lib/events/emit";
import { conflictResult } from "@/lib/live/conflict";
import { flushPersistence, preparePgRequest } from "@/lib/persistence/sync";
import { requirePermission } from "@/lib/permissions/check";
import { requireSession } from "@/modules/auth/actions";
import { companyReferences } from "@/modules/directory/references";
import {
  createCompany,
  createContact,
  getCompany,
  getContact,
  listCompanies,
  listContacts,
  listDeletedDirectory,
  restoreCompany,
  restoreContact,
  softDeleteCompany,
  softDeleteContact,
  updateCompany,
  updateContact,
  type CompanyType,
} from "@/modules/directory/store";

export async function listCompaniesAction(type?: CompanyType) {
  const session = await requireSession();
  await requirePermission(session, "directory.view");
  await preparePgRequest(null, { forceReload: true });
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

  await flushPersistence(null);
  revalidateDirectory(company.id);
  return { ok: true as const, company };
}

const companyUpdateSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(200),
  company_type: z.enum(["client", "consultant", "contractor", "supplier", "other"]),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  city: z.string().optional(),
});

type CompanyFields = {
  name: string;
  company_type: CompanyType;
  email?: string | null;
  phone?: string | null;
  city?: string | null;
};

type ContactFields = {
  full_name: string;
  email?: string | null;
  phone?: string | null;
  job_title?: string | null;
};

/**
 * Compare-and-set without an updated_at column: the form sends the values it
 * loaded; if the stored row no longer matches, someone else saved first.
 */
function changedSince<T extends Record<string, unknown>>(
  current: T,
  expected: Partial<T> | undefined
): boolean {
  if (!expected) return false;
  const norm = (v: unknown) => (v == null ? "" : String(v));
  return Object.entries(expected).some(([k, v]) => norm(current[k]) !== norm(v));
}

export async function updateCompanyAction(input: {
  id: string;
  name: string;
  company_type: CompanyType;
  email?: string;
  phone?: string;
  city?: string;
  /** Values the editor loaded — enables the "changed by someone else" check. */
  expected?: Partial<CompanyFields>;
}) {
  const session = await requireSession();
  await requirePermission(session, "directory.edit", {
    entityType: "company",
    entityId: input.id,
  });

  const parsed = companyUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  await preparePgRequest(null, { forceReload: true });
  const existing = getCompany(parsed.data.id);
  if (!existing || existing.org_id !== session.org_id) {
    return { ok: false as const, error: "Company not found." };
  }
  if (changedSince(existing as unknown as Record<string, unknown>, input.expected)) {
    return conflictResult({ company: existing });
  }
  const before = { ...existing };
  const company = updateCompany(parsed.data.id, {
    name: parsed.data.name,
    company_type: parsed.data.company_type,
    email: parsed.data.email || null,
    phone: parsed.data.phone || null,
    city: parsed.data.city || null,
  });
  if (!company) return { ok: false as const, error: "Company not found." };

  const keys = ["name", "company_type", "email", "phone", "city"] as const;
  const changed_fields = keys.filter((k) => before[k] !== company[k]);

  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "company",
    entity_id: company.id,
    entity_label: company.name,
    before_data: before,
    after_data: company,
    changed_fields: [...changed_fields],
  });
  await flushPersistence(null);
  revalidateDirectory(company.id);
  return { ok: true as const, company };
}

export async function getCompanyAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.view");
  await preparePgRequest(null, { forceReload: true });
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

  await flushPersistence(null);
  revalidateDirectory(contact.company_id);
  return { ok: true as const, contact };
}

const contactUpdateSchema = z.object({
  id: z.string().uuid(),
  full_name: z.string().min(1).max(120),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().optional(),
  job_title: z.string().optional(),
});

export async function updateContactAction(input: {
  id: string;
  full_name: string;
  email?: string;
  phone?: string;
  job_title?: string;
  expected?: Partial<ContactFields>;
}) {
  const session = await requireSession();
  await requirePermission(session, "directory.edit", {
    entityType: "contact",
    entityId: input.id,
  });

  const parsed = contactUpdateSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid" };
  }

  // Another worker may hold the newer row — read Postgres, not stale RAM.
  await preparePgRequest(null, { forceReload: true });
  const existing = getContact(parsed.data.id);
  if (!existing || existing.org_id !== session.org_id) {
    return { ok: false as const, error: "Contact not found." };
  }
  if (changedSince(existing as unknown as Record<string, unknown>, input.expected)) {
    return conflictResult({ contact: existing });
  }
  const before = { ...existing };
  const contact = updateContact(parsed.data.id, {
    full_name: parsed.data.full_name,
    email: parsed.data.email || null,
    phone: parsed.data.phone || null,
    job_title: parsed.data.job_title || null,
  });
  if (!contact) return { ok: false as const, error: "Contact not found." };

  const keys = ["full_name", "email", "phone", "job_title"] as const;
  const changed_fields = keys.filter((k) => before[k] !== contact[k]);

  await logAudit({
    session,
    org_id: session.org_id,
    action: "update",
    entity_type: "contact",
    entity_id: contact.id,
    entity_label: contact.full_name,
    before_data: before,
    after_data: contact,
    changed_fields: [...changed_fields],
  });
  await flushPersistence(null);
  revalidateDirectory(contact.company_id);
  return { ok: true as const, contact };
}

function revalidateDirectory(companyId?: string) {
  revalidatePath("/directory");
  revalidatePath("/directory/deleted");
  revalidatePath("/procurement/suppliers");
  if (companyId) {
    revalidatePath(`/directory/${companyId}`);
    revalidatePath(`/procurement/suppliers/${companyId}`);
  }
}

export async function companyReferencesAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.view");
  await preparePgRequest(null, { forceReload: true });
  return companyReferences(id, session);
}

export async function deleteCompanyAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.delete", {
    entityType: "company",
    entityId: id,
  });
  await preparePgRequest(null, { forceReload: true });
  const company = getCompany(id);
  if (!company || company.org_id !== session.org_id) {
    return { ok: false as const, error: "Company not found." };
  }
  const before = { ...company };
  const references = companyReferences(id, session);
  const deleted = softDeleteCompany(id, session.sub);
  if (!deleted) return { ok: false as const, error: "Company not found." };

  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "company",
    entity_id: id,
    entity_label: company.name,
    before_data: before,
    after_data: { ...deleted, references },
    changed_fields: ["deleted_at", "deleted_by"],
  });
  await flushPersistence(null);
  revalidateDirectory(id);
  return { ok: true as const };
}

export async function restoreCompanyAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.manage", {
    entityType: "company",
    entityId: id,
  });
  const existing = getCompany(id, { includeDeleted: true });
  if (!existing || existing.org_id !== session.org_id || !existing.deleted_at) {
    return { ok: false as const, error: "Deleted company not found." };
  }
  const before = { ...existing };
  const restored = restoreCompany(id);
  if (!restored) return { ok: false as const, error: "Deleted company not found." };

  await logAudit({
    session,
    org_id: session.org_id,
    action: "restore",
    entity_type: "company",
    entity_id: id,
    entity_label: restored.name,
    before_data: before,
    after_data: restored,
    changed_fields: ["deleted_at", "deleted_by"],
  });
  await flushPersistence(null);
  revalidateDirectory(id);
  return { ok: true as const };
}

export async function deleteContactAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.delete", {
    entityType: "contact",
    entityId: id,
  });
  const contact = getContact(id);
  if (!contact || contact.org_id !== session.org_id) {
    return { ok: false as const, error: "Contact not found." };
  }
  const before = { ...contact };
  const deleted = softDeleteContact(id, session.sub);
  if (!deleted) return { ok: false as const, error: "Contact not found." };

  await logAudit({
    session,
    org_id: session.org_id,
    action: "delete",
    entity_type: "contact",
    entity_id: id,
    entity_label: contact.full_name,
    before_data: before,
    after_data: deleted,
    changed_fields: ["deleted_at", "deleted_by"],
  });
  await flushPersistence(null);
  revalidateDirectory(contact.company_id);
  return { ok: true as const };
}

export async function restoreContactAction(id: string) {
  const session = await requireSession();
  await requirePermission(session, "directory.manage", {
    entityType: "contact",
    entityId: id,
  });
  const existing = getContact(id, { includeDeleted: true });
  if (!existing || existing.org_id !== session.org_id || !existing.deleted_at) {
    return { ok: false as const, error: "Deleted contact not found." };
  }
  if (!getCompany(existing.company_id)) {
    return {
      ok: false as const,
      error: "Restore the contact's company first.",
    };
  }
  const before = { ...existing };
  const restored = restoreContact(id);
  if (!restored) return { ok: false as const, error: "Deleted contact not found." };

  await logAudit({
    session,
    org_id: session.org_id,
    action: "restore",
    entity_type: "contact",
    entity_id: id,
    entity_label: restored.full_name,
    before_data: before,
    after_data: restored,
    changed_fields: ["deleted_at", "deleted_by"],
  });
  await flushPersistence(null);
  revalidateDirectory(restored.company_id);
  return { ok: true as const };
}

export async function listDeletedDirectoryAction() {
  const session = await requireSession();
  await requirePermission(session, "directory.manage");
  await preparePgRequest(null, { forceReload: true });
  const names = new Map(listLocalUsers().map((u) => [u.id, u.full_name]));
  const nameOf = (id: string | null | undefined) =>
    id ? (names.get(id) ?? null) : null;
  const { companies, contacts } = listDeletedDirectory(session.org_id);
  return {
    companies: companies.map((c) => ({
      ...c,
      deleted_by_name: nameOf(c.deleted_by),
      references: companyReferences(c.id, session),
    })),
    contacts: contacts.map((c) => ({ ...c, deleted_by_name: nameOf(c.deleted_by) })),
  };
}
