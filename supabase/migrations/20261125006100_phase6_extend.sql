-- Phase 6 — portals, alert channels, AI summaries (for later Supabase)
-- App runtime today uses src/modules/extend/store.ts (in-memory), not these tables.
-- Never applied to local Docker appdb as of 2026-11-25 inventory.

create table public.portal_users (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  email text not null,
  display_name text not null,
  portal text not null,
  last_login_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.alert_channels (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  channel text not null,
  target text not null,
  enabled boolean not null default false,
  last_sent_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.ai_summaries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  kind text not null,
  draft text not null,
  status text not null default 'draft',
  reviewed_by text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

alter table public.portal_users enable row level security;
alter table public.alert_channels enable row level security;
alter table public.ai_summaries enable row level security;
