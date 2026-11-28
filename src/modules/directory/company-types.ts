export const COMPANY_TYPE_OPTIONS = [
  { value: "client", label: "Client" },
  { value: "consultant", label: "Consultant" },
  { value: "contractor", label: "Contractor" },
  { value: "supplier", label: "Supplier" },
  { value: "other", label: "Other" },
] as const;

export type CompanyTypeOption = (typeof COMPANY_TYPE_OPTIONS)[number]["value"];

/** Client-safe company row (no store / node imports). */
export type DirectoryCompany = {
  id: string;
  name: string;
  company_type: CompanyTypeOption;
  email: string | null;
  phone: string | null;
  city: string | null;
};

/** Client-safe contact row. */
export type DirectoryContact = {
  id: string;
  company_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  job_title: string | null;
  is_primary: boolean;
};
