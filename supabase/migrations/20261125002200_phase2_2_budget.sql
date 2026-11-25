-- Phase 2.2 — Cost codes & budget lines

create table public.cost_codes (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  code text not null,
  name text not null,
  category text not null default 'general',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, code)
);

create table public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id) on delete cascade,
  cost_code_id uuid not null references public.cost_codes (id),
  original_amount_base numeric(16, 2) not null default 0,
  revised_amount_base numeric(16, 2) not null default 0,
  committed_base numeric(16, 2) not null default 0,
  actual_base numeric(16, 2) not null default 0,
  forecast_base numeric(16, 2) not null default 0,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (project_id, cost_code_id)
);

create trigger cost_codes_set_updated_at before update on public.cost_codes
  for each row execute function public.set_updated_at();
create trigger budget_lines_set_updated_at before update on public.budget_lines
  for each row execute function public.set_updated_at();

alter table public.cost_codes enable row level security;
alter table public.budget_lines enable row level security;

create policy cost_codes_select on public.cost_codes
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('budget.view'));

create policy cost_codes_write on public.cost_codes
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('budget.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('budget.manage'));

create policy budget_lines_select on public.budget_lines
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('budget.view', project_id));

create policy budget_lines_write on public.budget_lines
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('budget.edit', project_id))
  with check (org_id = public.current_org_id() and public.has_permission('budget.edit', project_id));
