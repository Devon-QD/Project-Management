-- Multi-view analytics schema (Board / Gantt / Workload / Roadmap).
-- UX reference: Monday.com Work OS (same items → multi-view) + Linear-like
-- density for status / critical path. Estimates are hours only (no story points).
--
-- Live Postgres SoT uses the persistence-layer shape (text ids, sort_order,
-- extra jsonb). App boot ensureSchema also ADD COLUMN IF NOT EXISTS / CREATE
-- TABLE IF NOT EXISTS from ENTITY_SPECS — this migration seeds existing DBs
-- without wiping volumes.

-- 1) Append-oriented status history (peer of task_date_changes).
create table if not exists public.task_status_events (
  id text primary key,
  org_id text,
  project_id text,
  task_id text,
  from_status text,
  to_status text,
  changed_at timestamptz,
  changed_by text,
  changed_by_name text,
  sort_order integer not null default 0,
  extra jsonb
);

create index if not exists task_status_events_org_id_idx
  on public.task_status_events (org_id);
create index if not exists task_status_events_project_id_idx
  on public.task_status_events (project_id);
create index if not exists task_status_events_task_id_idx
  on public.task_status_events (task_id);
create index if not exists task_status_events_changed_at_idx
  on public.task_status_events (changed_at desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'task_status_events_task_id_fkey'
  ) then
    alter table public.task_status_events
      add constraint task_status_events_task_id_fkey
      foreign key (task_id) references public.tasks (id)
      on delete cascade deferrable initially deferred;
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'task_status_events_project_id_fkey'
  ) then
    alter table public.task_status_events
      add constraint task_status_events_project_id_fkey
      foreign key (project_id) references public.projects (id)
      on delete cascade deferrable initially deferred;
  end if;
end $$;

alter table public.task_status_events enable row level security;

-- 2) Task estimate (hours only) + roadmap fields.
alter table public.tasks
  add column if not exists estimate_hours double precision;
alter table public.tasks
  add column if not exists roadmap_horizon text;
alter table public.tasks
  add column if not exists target_quarter text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'tasks_roadmap_horizon_check'
  ) then
    alter table public.tasks
      add constraint tasks_roadmap_horizon_check
      check (
        roadmap_horizon is null
        or roadmap_horizon in ('now', 'next', 'later')
      );
  end if;
end $$;

-- 3) Project roadmap fields (same enum values).
alter table public.projects
  add column if not exists roadmap_horizon text;
alter table public.projects
  add column if not exists target_quarter text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'projects_roadmap_horizon_check'
  ) then
    alter table public.projects
      add constraint projects_roadmap_horizon_check
      check (
        roadmap_horizon is null
        or roadmap_horizon in ('now', 'next', 'later')
      );
  end if;
end $$;

-- 4) Local users / profiles capacity for Workload view.
alter table public.users
  add column if not exists weekly_capacity_hours double precision default 40;

update public.users
set weekly_capacity_hours = 40
where weekly_capacity_hours is null;
