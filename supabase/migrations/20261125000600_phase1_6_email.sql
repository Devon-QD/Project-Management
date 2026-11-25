-- Phase 1.6 — email settings + delivery log

create table public.email_settings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) unique,
  provider text not null default 'smtp' check (provider in ('smtp', 'resend')),
  from_name text not null default 'PM-TU',
  from_email text not null default 'noreply@example.com',
  reply_to text,
  smtp_host text,
  smtp_port int default 587,
  smtp_username text,
  -- password stored in Vault / env; never returned to client
  smtp_password_secret_id text,
  smtp_secure boolean not null default false,
  resend_api_key_secret_id text,
  fallback_provider text check (fallback_provider is null or fallback_provider in ('smtp', 'resend')),
  enabled boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create trigger email_settings_set_updated_at
before update on public.email_settings
for each row execute function public.set_updated_at();

create table public.email_messages (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  to_email text not null,
  to_name text,
  subject text not null,
  template_key text,
  html_body text,
  text_body text,
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'sent', 'failed', 'bounced')),
  attempts int not null default 0,
  max_attempts int not null default 3,
  provider text,
  provider_message_id text,
  last_error text,
  scheduled_at timestamptz not null default timezone('utc', now()),
  sent_at timestamptz,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1
);

create index email_messages_org_status_idx on public.email_messages (org_id, status, scheduled_at);
create index email_messages_to_idx on public.email_messages (to_email);

create trigger email_messages_set_updated_at
before update on public.email_messages
for each row execute function public.set_updated_at();

alter table public.email_settings enable row level security;
alter table public.email_messages enable row level security;

create policy email_settings_select on public.email_settings
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('email_settings.manage'));

create policy email_settings_write on public.email_settings
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('email_settings.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('email_settings.manage'));

create policy email_messages_select on public.email_messages
  for select to authenticated
  using (org_id = public.current_org_id() and public.has_permission('email_settings.manage'));

create policy email_messages_insert on public.email_messages
  for insert to authenticated
  with check (org_id = public.current_org_id());
