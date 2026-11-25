-- Phase 1.2 — Sessions / known devices (auth_events arrive in 1.3)

create table public.known_devices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_hash text not null,
  label text,
  user_agent text,
  first_seen_at timestamptz not null default timezone('utc', now()),
  last_seen_at timestamptz not null default timezone('utc', now()),
  last_ip text,
  trusted boolean not null default false,
  revoked_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (user_id, device_hash)
);

create index known_devices_user_id_idx on public.known_devices (user_id);

create trigger known_devices_set_updated_at
before update on public.known_devices
for each row execute function public.set_updated_at();

create table public.user_sessions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_id uuid references public.known_devices (id),
  session_token_hash text not null unique,
  ip text,
  user_agent text,
  location text,
  created_at timestamptz not null default timezone('utc', now()),
  last_active_at timestamptz not null default timezone('utc', now()),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create index user_sessions_user_id_idx on public.user_sessions (user_id);

create trigger user_sessions_set_updated_at
before update on public.user_sessions
for each row execute function public.set_updated_at();

alter table public.known_devices enable row level security;
alter table public.user_sessions enable row level security;
