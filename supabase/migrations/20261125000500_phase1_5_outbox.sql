-- Phase 1.5 — domain_events outbox (partitioned)

create table public.domain_events (
  id uuid not null default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  occurred_at timestamptz not null default timezone('utc', now()),
  event_key text not null,
  entity_type text not null,
  entity_id uuid,
  project_id uuid,
  actor_id uuid,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  attempts int not null default 0,
  last_error text,
  primary key (id, occurred_at)
) partition by range (occurred_at);

create table public.domain_events_2026_11 partition of public.domain_events
  for values from ('2026-11-01') to ('2026-12-01');
create table public.domain_events_2026_12 partition of public.domain_events
  for values from ('2026-12-01') to ('2027-01-01');
create table public.domain_events_default partition of public.domain_events default;

create index domain_events_unprocessed_idx
  on public.domain_events (occurred_at)
  where processed_at is null;
create index domain_events_org_idx on public.domain_events (org_id, occurred_at desc);
create index domain_events_key_idx on public.domain_events (event_key, occurred_at desc);

alter table public.domain_events enable row level security;

create policy domain_events_select on public.domain_events
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('audit.view'));

create policy domain_events_insert on public.domain_events
  for insert to authenticated
  with check (org_id = public.current_org_id());
