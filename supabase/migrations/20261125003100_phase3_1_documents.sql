-- Phase 3.1 — Documents & revisions

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  project_id uuid not null references public.projects (id),
  title text not null,
  doc_type text not null default 'drawing',
  current_revision text not null default 'A',
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create table public.document_revisions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  document_id uuid not null references public.documents (id) on delete cascade,
  revision text not null,
  file_name text not null,
  file_url text,
  notes text,
  uploaded_at timestamptz not null default timezone('utc', now()),
  uploaded_by uuid
);

create trigger documents_set_updated_at before update on public.documents
  for each row execute function public.set_updated_at();

alter table public.documents enable row level security;
alter table public.document_revisions enable row level security;

create policy documents_select on public.documents
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('documents.view', project_id));

create policy documents_write on public.documents
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('documents.create', project_id))
  with check (org_id = public.current_org_id() and public.has_permission('documents.create', project_id));
