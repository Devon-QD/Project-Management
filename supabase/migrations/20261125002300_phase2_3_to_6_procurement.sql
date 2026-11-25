-- Phase 2.3–2.6 — PRs, POs, approvals, deliveries (schema)

create table public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  title text not null,
  status text not null default 'draft',
  requested_by uuid,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.purchase_request_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  pr_id uuid not null references public.purchase_requests (id) on delete cascade,
  description text not null,
  qty numeric(16, 2) not null,
  unit text not null default 'ea',
  cost_code_id uuid references public.cost_codes (id),
  est_unit_price_base numeric(16, 2) not null default 0
);

create table public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  pr_id uuid references public.purchase_requests (id),
  supplier_id uuid not null references public.companies (id),
  number text not null,
  status text not null default 'draft',
  currency text not null default 'TTD',
  fx_rate numeric(16, 6) not null default 1,
  total numeric(16, 2) not null default 0,
  total_base numeric(16, 2) not null default 0,
  expected_delivery date,
  submitted_at timestamptz,
  approved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, number)
);

create table public.po_line_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  po_id uuid not null references public.purchase_orders (id) on delete cascade,
  description text not null,
  qty numeric(16, 2) not null,
  unit_price numeric(16, 2) not null,
  cost_code_id uuid references public.cost_codes (id),
  amount numeric(16, 2) not null,
  amount_base numeric(16, 2) not null
);

-- UNUSED_BY_APP (2026-11-25): local procurement store keeps task links as
-- purchase_orders.task_ids (string[]); no reader of this join table exists.
-- Kept for SPEC procurement schema / future Supabase normalize. Auth/audit/
-- procurement hubs remain in use — do not drop this migration file.
create table public.po_task_links (
  po_id uuid not null references public.purchase_orders (id) on delete cascade,
  task_id uuid not null references public.tasks (id) on delete cascade,
  primary key (po_id, task_id)
);

create table public.approval_rules (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  min_amount_base numeric(16, 2) not null default 0,
  max_amount_base numeric(16, 2),
  approver_role text not null,
  escalate_after_hours int not null default 48,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.approvals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  entity_type text not null,
  entity_id uuid not null,
  status text not null default 'pending',
  assignee_role text not null,
  amount_base numeric(16, 2) not null,
  due_at timestamptz not null,
  decided_at timestamptz,
  decided_by uuid,
  comment text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  po_id uuid not null references public.purchase_orders (id),
  project_id uuid not null references public.projects (id),
  status text not null default 'scheduled',
  expected_date date not null,
  received_date date,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

alter table public.purchase_requests enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.approvals enable row level security;
alter table public.deliveries enable row level security;

create policy purchase_orders_select on public.purchase_orders
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('procurement.view', project_id));

create policy purchase_orders_write on public.purchase_orders
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('procurement.create', project_id))
  with check (org_id = public.current_org_id() and public.has_permission('procurement.create', project_id));

create policy approvals_select on public.approvals
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('procurement.approve'));

create policy deliveries_select on public.deliveries
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('procurement.view', project_id));
