-- Phase 1.3 — auth_events + audit_log (append-only, hash chain, monthly partitions)

create extension if not exists pgcrypto;

create table public.auth_events (
  id uuid not null default gen_random_uuid(),
  org_id uuid references public.organizations (id),
  occurred_at timestamptz not null default timezone('utc', now()),
  event_type text not null,
  user_id uuid,
  email_attempted text,
  ip text,
  city text,
  region text,
  country text,
  user_agent text,
  device_type text,
  new_device boolean not null default false,
  new_country boolean not null default false,
  suspicious boolean not null default false,
  suspicious_reason text,
  failure_reason text,
  request_id text,
  prev_hash text,
  hash text not null,
  primary key (id, occurred_at)
) partition by range (occurred_at);

create table public.auth_events_2026_11 partition of public.auth_events
  for values from ('2026-11-01') to ('2026-12-01');
create table public.auth_events_2026_12 partition of public.auth_events
  for values from ('2026-12-01') to ('2027-01-01');
create table public.auth_events_default partition of public.auth_events default;

create index auth_events_user_id_idx on public.auth_events (user_id, occurred_at desc);
create index auth_events_suspicious_idx on public.auth_events (suspicious, occurred_at desc);

create table public.audit_log (
  id uuid not null default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  occurred_at timestamptz not null default timezone('utc', now()),
  actor_id uuid,
  actor_name text,
  actor_email text,
  actor_role text,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  entity_label text,
  project_id uuid,
  before_data jsonb,
  after_data jsonb,
  changed_fields text[],
  ip text,
  user_agent text,
  request_id text,
  prev_hash text,
  hash text not null,
  primary key (id, occurred_at)
) partition by range (occurred_at);

create table public.audit_log_2026_11 partition of public.audit_log
  for values from ('2026-11-01') to ('2026-12-01');
create table public.audit_log_2026_12 partition of public.audit_log
  for values from ('2026-12-01') to ('2027-01-01');
create table public.audit_log_default partition of public.audit_log default;

create index audit_log_org_occurred_idx on public.audit_log (org_id, occurred_at desc);
create index audit_log_entity_idx on public.audit_log (entity_type, entity_id);

-- Append-only: block UPDATE/DELETE/TRUNCATE
create or replace function public.deny_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'Append-only table: % changes are not allowed', tg_table_name;
end;
$$;

create trigger auth_events_deny_update before update on public.auth_events
  for each row execute function public.deny_mutation();
create trigger auth_events_deny_delete before delete on public.auth_events
  for each row execute function public.deny_mutation();
create trigger audit_log_deny_update before update on public.audit_log
  for each row execute function public.deny_mutation();
create trigger audit_log_deny_delete before delete on public.audit_log
  for each row execute function public.deny_mutation();

alter table public.auth_events enable row level security;
alter table public.audit_log enable row level security;

-- Generic audit trigger for business tables (attach per-table later)
create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_action text;
  v_before jsonb;
  v_after jsonb;
  v_prev text;
  v_hash text;
begin
  if tg_op = 'INSERT' then
    v_action := 'create';
    v_after := to_jsonb(new);
    v_org := coalesce((v_after->>'org_id')::uuid, null);
  elsif tg_op = 'UPDATE' then
    v_action := case when new.deleted_at is not null and old.deleted_at is null then 'delete' else 'update' end;
    v_before := to_jsonb(old);
    v_after := to_jsonb(new);
    v_org := coalesce((v_after->>'org_id')::uuid, (v_before->>'org_id')::uuid);
  else
    return null;
  end if;

  select hash into v_prev from public.audit_log
  where org_id = v_org
  order by occurred_at desc
  limit 1;

  v_hash := encode(digest(coalesce(v_prev, '') || coalesce(v_before::text, '') || coalesce(v_after::text, '') || clock_timestamp()::text, 'sha256'), 'hex');

  insert into public.audit_log (
    org_id, action, entity_type, entity_id, entity_label,
    before_data, after_data, prev_hash, hash
  ) values (
    v_org,
    v_action,
    tg_table_name,
    coalesce((v_after->>'id')::uuid, (v_before->>'id')::uuid),
    coalesce(v_after->>'name', v_after->>'full_name', v_after->>'email', v_after->>'code'),
    v_before,
    v_after,
    v_prev,
    v_hash
  );

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
