-- Phase 1.10 — Projects, templates, members, custom fields, saved views

create type public.project_status as enum (
  'draft',
  'active',
  'on_hold',
  'completed',
  'cancelled'
);

create table public.project_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  description text,
  default_tasks jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  code text not null,
  name text not null,
  description text,
  status public.project_status not null default 'draft',
  client_company_id uuid references public.companies (id),
  template_id uuid references public.project_templates (id),
  start_date date,
  end_date date,
  health text not null default 'green' check (health in ('green', 'amber', 'red')),
  custom_fields jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, code)
);

create index projects_org_id_idx on public.projects (org_id);
create index projects_status_idx on public.projects (org_id, status);

create trigger projects_set_updated_at
before update on public.projects
for each row execute function public.set_updated_at();

create trigger projects_audit
after insert or update on public.projects
for each row execute function public.audit_row_change();

create table public.project_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null,
  project_role text not null default 'member',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (project_id, user_id)
);

create table public.custom_field_defs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  entity_type text not null default 'project',
  key text not null,
  label text not null,
  field_type text not null default 'text',
  options jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, entity_type, key)
);

create table public.saved_views (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  user_id uuid,
  entity_type text not null default 'project',
  name text not null,
  filters jsonb not null default '{}'::jsonb,
  columns jsonb not null default '[]'::jsonb,
  is_shared boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

alter table public.project_templates enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.custom_field_defs enable row level security;
alter table public.saved_views enable row level security;

create policy projects_select on public.projects
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('projects.view', id) and deleted_at is null);

create policy projects_insert on public.projects
  for insert to authenticated
  with check (org_id = public.current_org_id() and public.has_permission('projects.create'));

create policy projects_update on public.projects
  for update to authenticated
  using (org_id = public.current_org_id() and public.has_permission('projects.edit', id));

create policy project_members_select on public.project_members
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('projects.view', project_id));

create policy project_templates_select on public.project_templates
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('projects.view'));

create policy custom_field_defs_select on public.custom_field_defs
  for select to authenticated
  using (org_id = public.current_org_id());

create policy saved_views_select on public.saved_views
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and (is_shared or user_id = auth.uid() or user_id is null)
  );
