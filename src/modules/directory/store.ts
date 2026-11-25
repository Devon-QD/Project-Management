import { randomUUID } from "node:crypto";

import { DEMO_ORG_ID } from "@/lib/permissions";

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
  version: number;
};

const companies: Company[] = [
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
];

const contacts: Contact[] = [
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
];

export function listCompanies(opts?: { type?: CompanyType; q?: string }) {
  let rows = companies.filter((c) => !c.deleted_at);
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

export function getCompany(id: string) {
  return companies.find((c) => c.id === id && !c.deleted_at) ?? null;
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
  return row;
}

export function listContacts(companyId: string) {
  return contacts.filter((c) => c.company_id === companyId && !c.deleted_at);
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
        (c.full_name.toLowerCase().includes(query) ||
          (c.email?.toLowerCase().includes(query) ?? false))
    ),
  };
}
