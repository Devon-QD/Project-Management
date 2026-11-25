-- Phase 1.11 — Tasks, comments, checklists, presence

create type public.task_status as enum (
  'todo', 'in_progress', 'blocked', 'done', 'cancelled'
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id) on delete cascade,
  title text not null,
  description text,
  status public.task_status not null default 'todo',
  priority text not null default 'medium',
  assignee_id uuid,
  start_date date,
  end_date date,
  progress int not null default 0 check (progress between 0 and 100),
  parent_id uuid references public.tasks (id),
  depends_on uuid[] not null default '{}',
  checklist jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create index tasks_project_id_idx on public.tasks (project_id);
create index tasks_assignee_idx on public.tasks (assignee_id);

create trigger tasks_set_updated_at
before update on public.tasks
for each row execute function public.set_updated_at();

create trigger tasks_audit
after insert or update on public.tasks
for each row execute function public.audit_row_change();

create table public.task_comments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  task_id uuid not null references public.tasks (id) on delete cascade,
  body text not null,
  mentions text[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.presence (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null,
  user_id uuid not null,
  user_name text not null,
  entity_type text not null default 'task',
  entity_id uuid,
  last_seen_at timestamptz not null default timezone('utc', now()),
  unique (project_id, user_id, entity_type, entity_id)
);

alter table public.tasks enable row level security;
alter table public.task_comments enable row level security;
alter table public.presence enable row level security;

create policy tasks_select on public.tasks
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('tasks.view', project_id) and deleted_at is null);

create policy tasks_insert on public.tasks
  for insert to authenticated
  with check (org_id = public.current_org_id() and public.has_permission('tasks.create', project_id));

create policy tasks_update on public.tasks
  for update to authenticated
  using (org_id = public.current_org_id() and public.has_permission('tasks.edit', project_id));

create policy task_comments_select on public.task_comments
  for select to authenticated
  using (org_id = public.current_org_id());

create policy task_comments_insert on public.task_comments
  for insert to authenticated
  with check (org_id = public.current_org_id());

create policy presence_all on public.presence
  for all to authenticated
  using (org_id = public.current_org_id())
  with check (org_id = public.current_org_id());
