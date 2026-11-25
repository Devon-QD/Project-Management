-- Phase 5 — scale & integrate (tables for later Supabase)
-- App runtime today uses src/modules/scale/store.ts (in-memory), not these tables.
-- Never applied to local Docker appdb as of 2026-11-25 inventory.

create table public.offline_drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  kind text not null,
  payload jsonb not null default '{}',
  synced boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

-- REMOVED_DUPLICATE_CREATE (2026-11-25): public.company_compliance_docs is
-- already created in 20261125002100_phase2_1_suppliers.sql (richer schema with
-- title/file_url/status). A second CREATE here would fail on migrate. Scale
-- local store reads the in-memory ComplianceDoc list, not SQL.

create table public.safety_incidents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  title text not null,
  severity text not null default 'medium',
  status text not null default 'open',
  reported_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.payment_applications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  number text not null,
  period text not null,
  amount_base numeric(16, 2) not null,
  retention_base numeric(16, 2) not null default 0,
  status text not null default 'draft',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

-- REMOVED_DUPLICATE_CREATE (2026-11-25): public.exchange_rates is already
-- created in 20261125000100_phase1_1_core.sql (org-scoped from/to/effective_on).
-- Phase 5 attempted a conflicting feed-shaped redefine (base/quote/as_of).
-- Scale local store keeps FX in memory; future SQL should ALTER or add a
-- separate exchange_rate_feeds table — not recreate.

create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  prefix text not null,
  hash text not null,
  scopes text[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  revoked_at timestamptz,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.webhooks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  url text not null,
  events text[] not null default '{}',
  secret text not null,
  enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  webhook_id uuid not null references public.webhooks (id),
  event_key text not null,
  status text not null,
  attempted_at timestamptz not null default timezone('utc', now())
);

create table public.custom_report_definitions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  data_source text not null,
  columns text[] not null default '{}',
  filters text,
  chart text not null default 'table',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

alter table public.offline_drafts enable row level security;
-- company_compliance_docs RLS already enabled in phase2_1_suppliers
alter table public.safety_incidents enable row level security;
alter table public.payment_applications enable row level security;
alter table public.api_keys enable row level security;
alter table public.webhooks enable row level security;
alter table public.custom_report_definitions enable row level security;
