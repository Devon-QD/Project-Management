-- Phase 1.9 — Directory: companies & contacts

create type public.company_type as enum (
  'client',
  'consultant',
  'contractor',
  'supplier',
  'other'
);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  name text not null,
  trading_name text,
  company_type public.company_type not null default 'client',
  registration_no text,
  tax_id text,
  email text,
  phone text,
  website text,
  address_line1 text,
  address_line2 text,
  city text,
  country text not null default 'Trinidad and Tobago',
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create index companies_org_id_idx on public.companies (org_id);
create index companies_type_idx on public.companies (org_id, company_type);
create index companies_name_idx on public.companies (org_id, name);

create trigger companies_set_updated_at
before update on public.companies
for each row execute function public.set_updated_at();

create trigger companies_audit
after insert or update on public.companies
for each row execute function public.audit_row_change();

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  company_id uuid not null references public.companies (id),
  full_name text not null,
  email text,
  phone text,
  job_title text,
  is_primary boolean not null default false,
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create index contacts_company_id_idx on public.contacts (company_id);
create index contacts_org_id_idx on public.contacts (org_id);

create trigger contacts_set_updated_at
before update on public.contacts
for each row execute function public.set_updated_at();

create trigger contacts_audit
after insert or update on public.contacts
for each row execute function public.audit_row_change();

alter table public.companies enable row level security;
alter table public.contacts enable row level security;

create policy companies_select on public.companies
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.view') and deleted_at is null);

create policy companies_insert on public.companies
  for insert to authenticated
  with check (org_id = public.current_org_id() and public.has_permission('directory.create'));

create policy companies_update on public.companies
  for update to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.edit'));

create policy contacts_select on public.contacts
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.view') and deleted_at is null);

create policy contacts_insert on public.contacts
  for insert to authenticated
  with check (org_id = public.current_org_id() and public.has_permission('directory.create'));

create policy contacts_update on public.contacts
  for update to authenticated
  using (org_id = public.current_org_id() and public.has_permission('directory.edit'));
