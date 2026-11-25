-- Phase 1.1 — Organizations, profiles, roles, permissions, settings,
-- currencies, calendars (+ Trinidad & Tobago holidays).
-- Every business table: id, org_id, audit columns, deleted_at, version.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  new.version = coalesce(old.version, 0) + 1;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Organizations
-- ---------------------------------------------------------------------------

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  logo_url text,
  base_currency text not null default 'TTD',
  timezone text not null default 'America/Port_of_Spain',
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create trigger organizations_set_updated_at
before update on public.organizations
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Roles
-- ---------------------------------------------------------------------------

create table public.roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  description text,
  is_system boolean not null default false,
  project_visibility text not null default 'all'
    check (project_visibility in ('own', 'project', 'all')),
  require_mfa boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, name)
);

create index roles_org_id_idx on public.roles (org_id);

create trigger roles_set_updated_at
before update on public.roles
for each row execute function public.set_updated_at();

create table public.role_permissions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  role_id uuid not null references public.roles (id) on delete cascade,
  permission_key text not null,
  scope text not null default 'all'
    check (scope in ('own', 'project', 'all')),
  max_amount_base numeric(16, 2),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (role_id, permission_key)
);

create index role_permissions_role_id_idx on public.role_permissions (role_id);
create index role_permissions_org_id_idx on public.role_permissions (org_id);

create trigger role_permissions_set_updated_at
before update on public.role_permissions
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Profiles (1:1 with auth.users)
-- ---------------------------------------------------------------------------

create type public.profile_status as enum (
  'invited',
  'active',
  'locked',
  'deactivated'
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  org_id uuid not null references public.organizations (id),
  full_name text not null,
  email text not null,
  phone text,
  job_title text,
  avatar_url text,
  role_id uuid not null references public.roles (id),
  status public.profile_status not null default 'invited',
  mfa_required boolean not null default false,
  failed_login_count int not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  last_login_ip text,
  last_login_location text,
  theme text not null default 'light',
  timezone text not null default 'America/Port_of_Spain',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, email)
);

create index profiles_org_id_idx on public.profiles (org_id);
create index profiles_role_id_idx on public.profiles (role_id);
create index profiles_status_idx on public.profiles (status);

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Org settings (key/value)
-- ---------------------------------------------------------------------------

create table public.org_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  key text not null,
  value jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, key)
);

create trigger org_settings_set_updated_at
before update on public.org_settings
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Feature flags
-- UNUSED_BY_APP (2026-11-25): no TypeScript store or reader references this
-- table; kept for SPEC §schema / future Supabase. Do not drop without a
-- follow-up that either wires a local store or removes SPEC expectations.
-- ---------------------------------------------------------------------------

create table public.feature_flags (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations (id),
  key text not null,
  enabled boolean not null default false,
  rules jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, key)
);

create trigger feature_flags_set_updated_at
before update on public.feature_flags
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Currencies & exchange rates
-- ---------------------------------------------------------------------------

create table public.currencies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  code text not null,
  name text not null,
  symbol text not null,
  decimal_places int not null default 2,
  is_active boolean not null default true,
  is_base boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, code)
);

create trigger currencies_set_updated_at
before update on public.currencies
for each row execute function public.set_updated_at();

create table public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  from_currency text not null,
  to_currency text not null,
  rate numeric(18, 8) not null,
  effective_on date not null,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, from_currency, to_currency, effective_on)
);

create index exchange_rates_org_lookup_idx
  on public.exchange_rates (org_id, from_currency, to_currency, effective_on desc);

create trigger exchange_rates_set_updated_at
before update on public.exchange_rates
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Working calendars
-- ---------------------------------------------------------------------------

create table public.calendars (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  is_default boolean not null default false,
  work_week int[] not null default '{1,2,3,4,5}', -- Mon–Fri (ISO DOW)
  hours_per_day numeric(4, 2) not null default 8,
  timezone text not null default 'America/Port_of_Spain',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, name)
);

create trigger calendars_set_updated_at
before update on public.calendars
for each row execute function public.set_updated_at();

create table public.calendar_exceptions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  calendar_id uuid not null references public.calendars (id) on delete cascade,
  exception_date date not null,
  name text not null,
  is_working boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (calendar_id, exception_date)
);

create index calendar_exceptions_calendar_id_idx
  on public.calendar_exceptions (calendar_id);

create trigger calendar_exceptions_set_updated_at
before update on public.calendar_exceptions
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Enable RLS (policies arrive in 1.4; deny-by-default until then via no policies
-- for authenticated except service role — enable now so we never forget)
-- ---------------------------------------------------------------------------

alter table public.organizations enable row level security;
alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.profiles enable row level security;
alter table public.org_settings enable row level security;
alter table public.feature_flags enable row level security;
alter table public.currencies enable row level security;
alter table public.exchange_rates enable row level security;
alter table public.calendars enable row level security;
alter table public.calendar_exceptions enable row level security;
