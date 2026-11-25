-- Phase 4 — RFIs, submittals, change orders, punch, inspections, meetings, automations, pins

create table public.rfis (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  number text not null,
  subject text not null,
  question text not null,
  status text not null default 'open',
  answer text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.submittals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  number text not null,
  title text not null,
  status text not null default 'draft',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.change_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  number text not null,
  title text not null,
  amount_base numeric(16, 2) not null default 0,
  status text not null default 'draft',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.punch_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  title text not null,
  location text,
  status text not null default 'open',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.inspections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  title text not null,
  result text not null default 'pending',
  inspected_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  title text not null,
  meeting_at timestamptz not null,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  trigger text not null,
  action text not null,
  recipe text,
  enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.drawing_pins (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  document_id uuid,
  x numeric(8, 2) not null,
  y numeric(8, 2) not null,
  note text not null,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

alter table public.rfis enable row level security;
alter table public.submittals enable row level security;
alter table public.change_orders enable row level security;
alter table public.punch_items enable row level security;
alter table public.inspections enable row level security;
alter table public.meetings enable row level security;
alter table public.automations enable row level security;
alter table public.drawing_pins enable row level security;

create policy rfis_select on public.rfis for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('rfis.view', project_id));
create policy submittals_select on public.submittals for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('submittals.view', project_id));
create policy change_orders_select on public.change_orders for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('change_orders.view', project_id));
create policy punch_select on public.punch_items for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('punch.view', project_id));
