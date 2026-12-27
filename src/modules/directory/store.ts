import { randomUUID } from "node:crypto";
import { dismissLinkedNotices } from "@/modules/notifications/dismiss";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { persistentArray, touch } from "@/lib/persistence/state";

export type CompanyType =
  | "client"
  | "consultant"
  | "contractor"
  | "supplier"
  | "other";

export type Company = {
  id: string;
  org_id: string;
  name: string;
  trading_name: string | null;
  company_type: CompanyType;
  email: string | null;
  phone: string | null;
  city: string | null;
  country: string;
  notes: string | null;
  deleted_at: string | null;
  deleted_by?: string | null;
  version: number;
};

export type Contact = {
  id: string;
  org_id: string;
  company_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  is_primary: boolean;
  deleted_at: string | null;
  deleted_by?: string | null;
  version: number;
};

const companies: Company[] = persistentArray<Company>("companies", () => [
  {
    id: "00000000-0000-4000-8000-000000000301",
    org_id: DEMO_ORG_ID,
    name: "Chaguaramas Development Authority",
    trading_name: "CDA",
    company_type: "client",
    email: "projects@cda.gov.tt",
    phone: "+1-868-555-0100",
    city: "Chaguaramas",
    country: "Trinidad and Tobago",
    notes: "Primary demo client",
    deleted_at: null,
    version: 1,
  },
  {
    id: "00000000-0000-4000-8000-000000000302",
    org_id: DEMO_ORG_ID,
    name: "Gulf View Contractors Ltd",
    trading_name: null,
    company_type: "contractor",
    email: "ops@gulfview.tt",
    phone: "+1-868-555-0200",
    city: "San Fernando",
    country: "Trinidad and Tobago",
    notes: null,
    deleted_at: null,
    version: 1,
  },
]);

const contacts: Contact[] = persistentArray<Contact>("contacts", () => [
  {
    id: "00000000-0000-4000-8000-000000000311",
    org_id: DEMO_ORG_ID,
    company_id: companies[0]!.id,
    full_name: "Maya Ali",
    email: "maya.ali@cda.gov.tt",
    phone: "+1-868-555-0101",
    job_title: "Project Sponsor",
    is_primary: true,
    deleted_at: null,
    version: 1,
  },
]);

export function listCompanies(opts?: {
  type?: CompanyType;
  q?: string;
  includeDeleted?: boolean;
}) {
  let rows = opts?.includeDeleted
    ? [...companies]
    : companies.filter((c) => !c.deleted_at);
  if (opts?.type) rows = rows.filter((c) => c.company_type === opts.type);
  if (opts?.q) {
    const q = opts.q.toLowerCase();
    rows = rows.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.trading_name?.toLowerCase().includes(q) ?? false) ||
        (c.city?.toLowerCase().includes(q) ?? false)
    );
  }
  return rows;
}

export function getCompany(id: string, opts?: { includeDeleted?: boolean }) {
  return (
    companies.find(
      (c) => c.id === id && (opts?.includeDeleted || !c.deleted_at)
    ) ?? null
  );
}

/** Display name for references (POs, reports) — deleted companies keep their name. */
export function companyDisplayName(id: string | null | undefined) {
  if (!id) return null;
  return getCompany(id, { includeDeleted: true })?.name ?? null;
}

export function createCompany(input: {
  org_id: string;
  name: string;
  company_type: CompanyType;
  email?: string;
  phone?: string;
  city?: string;
}) {
  const row: Company = {
    id: randomUUID(),
    org_id: input.org_id,
    name: input.name,
    trading_name: null,
    company_type: input.company_type,
    email: input.email ?? null,
    phone: input.phone ?? null,
    city: input.city ?? null,
    country: "Trinidad and Tobago",
    notes: null,
    deleted_at: null,
    version: 1,
  };
  companies.push(row);
  touch("companies");
  return row;
}

export function updateCompany(
  id: string,
  patch: {
    name?: string;
    company_type?: CompanyType;
    email?: string | null;
    phone?: string | null;
    city?: string | null;
  }
) {
  const row = getCompany(id);
  if (!row) return null;
  if (patch.name !== undefined) row.name = patch.name;
  if (patch.company_type !== undefined) row.company_type = patch.company_type;
  if (patch.email !== undefined) row.email = patch.email;
  if (patch.phone !== undefined) row.phone = patch.phone;
  if (patch.city !== undefined) row.city = patch.city;
  row.version += 1;
  touch("companies");
  return row;
}

export function listContacts(companyId: string) {
  return contacts.filter((c) => c.company_id === companyId && !c.deleted_at);
}

export function getContact(id: string, opts?: { includeDeleted?: boolean }) {
  return (
    contacts.find(
      (c) => c.id === id && (opts?.includeDeleted || !c.deleted_at)
    ) ?? null
  );
}

function touchRow(row: Company | Contact) {
  touch("full_name" in row ? "contacts" : "companies");
}

function markDeleted<T extends Company | Contact>(row: T, by: string | null) {
  touchRow(row);
  row.deleted_at = new Date().toISOString();
  row.deleted_by = by;
  row.version += 1;
  return row;
}

function markRestored<T extends Company | Contact>(row: T) {
  touchRow(row);
  row.deleted_at = null;
  row.deleted_by = null;
  row.version += 1;
  return row;
}

/** Soft delete: the row stays so FKs, audit history and stored names survive. */
export function softDeleteCompany(id: string, by: string | null) {
  const row = getCompany(id);
  if (!row) return null;
  markDeleted(row, by);
  dismissLinkedNotices({ entityType: "company", entityId: id });
  dismissLinkedNotices({ entityType: "supplier", entityId: id });
  return row;
}

export function restoreCompany(id: string) {
  const row = companies.find((c) => c.id === id && c.deleted_at);
  return row ? markRestored(row) : null;
}

export function softDeleteContact(id: string, by: string | null) {
  const row = getContact(id);
  if (!row) return null;
  markDeleted(row, by);
  dismissLinkedNotices({ entityType: "contact", entityId: id });
  return row;
}

export function restoreContact(id: string) {
  const row = contacts.find((c) => c.id === id && c.deleted_at);
  return row ? markRestored(row) : null;
}

export function listDeletedDirectory(orgId: string) {
  const byDeletedDesc = (a: { deleted_at: string | null }, b: { deleted_at: string | null }) =>
    (b.deleted_at ?? "").localeCompare(a.deleted_at ?? "");
  return {
    companies: companies
      .filter((c) => c.org_id === orgId && c.deleted_at)
      .sort(byDeletedDesc),
    contacts: contacts
      .filter((c) => c.org_id === orgId && c.deleted_at)
      .sort(byDeletedDesc)
      .map((c) => ({
        ...c,
        company_name: companyDisplayName(c.company_id),
        company_deleted: !getCompany(c.company_id),
      })),
  };
}

export function createContact(input: {
  org_id: string;
  company_id: string;
  full_name: string;
  email?: string;
  phone?: string;
  job_title?: string;
  is_primary?: boolean;
}) {
  const row: Contact = {
    id: randomUUID(),
    org_id: input.org_id,
    company_id: input.company_id,
    full_name: input.full_name,
    email: input.email ?? null,
    phone: input.phone ?? null,
    job_title: input.job_title ?? null,
    is_primary: input.is_primary ?? false,
    deleted_at: null,
    version: 1,
  };
  contacts.push(row);
  touch("contacts");
  return row;
}

export function updateContact(
  id: string,
  patch: {
    full_name?: string;
    email?: string | null;
    phone?: string | null;
    job_title?: string | null;
  }
) {
  const row = getContact(id);
  if (!row) return null;
  if (patch.full_name !== undefined) row.full_name = patch.full_name;
  if (patch.email !== undefined) row.email = patch.email;
  if (patch.phone !== undefined) row.phone = patch.phone;
  if (patch.job_title !== undefined) row.job_title = patch.job_title;
  row.version += 1;
  touch("contacts");
  return row;
}

export function searchDirectory(q: string) {
  const query = q.trim().toLowerCase();
  if (!query) return { companies: [] as Company[], contacts: [] as Contact[] };
  return {
    companies: listCompanies({ q: query }),
    contacts: contacts.filter(
      (c) =>
        !c.deleted_at &&
        getCompany(c.company_id) !== null &&
        (c.full_name.toLowerCase().includes(query) ||
          (c.email?.toLowerCase().includes(query) ?? false))
    ),
  };
}
