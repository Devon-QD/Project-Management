/** Hand-written core types for Phase 1.1 until `supabase gen types` is available. */

export type ProfileStatus = "invited" | "active" | "locked" | "deactivated";

export type Organization = {
  id: string;
  name: string;
  logo_url: string | null;
  base_currency: string;
  timezone: string;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  version: number;
};

export type Role = {
  id: string;
  org_id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  project_visibility: "own" | "project" | "all";
  require_mfa: boolean;
  version: number;
};

export type RolePermission = {
  id: string;
  org_id: string;
  role_id: string;
  permission_key: string;
  scope: "own" | "project" | "all";
  max_amount_base: number | null;
};

export type Profile = {
  id: string;
  org_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  job_title: string | null;
  avatar_url: string | null;
  role_id: string;
  status: ProfileStatus;
  mfa_required: boolean;
  failed_login_count: number;
  locked_until: string | null;
  last_login_at: string | null;
  last_login_ip: string | null;
  last_login_location: string | null;
  theme: string;
  timezone: string;
  version: number;
};

export type Currency = {
  id: string;
  org_id: string;
  code: string;
  name: string;
  symbol: string;
  decimal_places: number;
  is_active: boolean;
  is_base: boolean;
};

export type Calendar = {
  id: string;
  org_id: string;
  name: string;
  is_default: boolean;
  work_week: number[];
  hours_per_day: number;
  timezone: string;
};

export type CalendarException = {
  id: string;
  org_id: string;
  calendar_id: string;
  exception_date: string;
  name: string;
  is_working: boolean;
};
