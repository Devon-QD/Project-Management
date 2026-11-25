-- Phase 2.1 — Supplier scorecard + compliance docs

create table public.supplier_scorecards (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  company_id uuid not null references public.companies (id) on delete cascade,
  rating numeric(3, 2) not null default 0 check (rating between 0 and 5),
  on_time_pct numeric(5, 2) not null default 0,
  spend_base numeric(16, 2) not null default 0,
  open_pos int not null default 0,
  late_deliveries int not null default 0,
  notes text,
  computed_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (org_id, company_id)
);

create trigger supplier_scorecards_set_updated_at
before update on public.supplier_scorecards
for each row execute function public.set_updated_at();

create table public.company_compliance_docs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  company_id uuid not null references public.companies (id) on delete cascade,
  doc_type text not null,
  title text not null,
  expiry_date date,
  file_url text,
  status text not null default 'valid'
    check (status in ('valid', 'expiring', 'expired', 'missing')),
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create index company_compliance_docs_company_idx on public.company_compliance_docs (company_id);
create index company_compliance_docs_expiry_idx on public.company_compliance_docs (expiry_date);

create trigger company_compliance_docs_set_updated_at
before update on public.company_compliance_docs
for each row execute function public.set_updated_at();

alter table public.supplier_scorecards enable row level security;
alter table public.company_compliance_docs enable row level security;

create policy supplier_scorecards_select on public.supplier_scorecards
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.view'));

create policy supplier_scorecards_write on public.supplier_scorecards
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.edit'))
  with check (org_id = public.current_org_id() and public.has_permission('directory.edit'));

create policy company_compliance_docs_select on public.company_compliance_docs
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.view'));

create policy company_compliance_docs_write on public.company_compliance_docs
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.edit'))
  with check (org_id = public.current_org_id() and public.has_permission('directory.edit'));
