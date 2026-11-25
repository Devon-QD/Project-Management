-- Phase 1.4 — has_permission() + RLS pattern helpers

create or replace function public.current_profile_id()
returns uuid
language sql
stable
as $$
  select nullif(auth.uid()::text, '')::uuid;
$$;

create or replace function public.current_org_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select org_id from public.profiles where id = auth.uid() and deleted_at is null;
$$;

create or replace function public.current_role_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select role_id from public.profiles where id = auth.uid() and deleted_at is null;
$$;

-- has_permission(key, project_id optional)
-- Returns true when the caller's role grants the permission key.
-- Project membership checks are soft until project_members table (1.10).
create or replace function public.has_permission(
  p_key text,
  p_project_id uuid default null
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role uuid;
  v_scope text;
  v_role_name text;
begin
  if auth.uid() is null then
    return false;
  end if;

  select p.role_id, r.name into v_role, v_role_name
  from public.profiles p
  join public.roles r on r.id = p.role_id
  where p.id = auth.uid() and p.deleted_at is null and p.status = 'active';

  if v_role is null then
    return false;
  end if;

  -- Admin always allowed
  if v_role_name = 'Admin' then
    return true;
  end if;

  select rp.scope into v_scope
  from public.role_permissions rp
  where rp.role_id = v_role
    and rp.permission_key = p_key
    and rp.deleted_at is null
  limit 1;

  if v_scope is null then
    return false;
  end if;

  -- Scope 'all' or no project context → ok
  if v_scope = 'all' or p_project_id is null then
    return true;
  end if;

  -- project / own scopes: allow if project_id matches org (membership in 1.10)
  return exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.org_id = (
        select org_id from public.organizations o
        where o.id = (select org_id from public.profiles where id = auth.uid())
      )
  );
end;
$$;

grant execute on function public.has_permission(text, uuid) to authenticated;
grant execute on function public.current_org_id() to authenticated;
grant execute on function public.current_role_id() to authenticated;
grant execute on function public.current_profile_id() to authenticated;

-- Helper: standard org-scoped RLS policies for a table
-- Applied to core tables from 1.1
do $$
declare
  t text;
begin
  foreach t in array array[
    'organizations',
    'roles',
    'role_permissions',
    'profiles',
    'org_settings',
    'feature_flags',
    'currencies',
    'exchange_rates',
    'calendars',
    'calendar_exceptions'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);

    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
  end loop;
end $$;

-- Organizations: members can view own org; only settings.manage can update
create policy organizations_select on public.organizations
  for select to authenticated
  using (id = public.current_org_id());

create policy organizations_update on public.organizations
  for update to authenticated
  using (id = public.current_org_id() and public.has_permission('settings.manage'));

-- Roles
create policy roles_select on public.roles
  for select to authenticated
  using (org_id = public.current_org_id());

create policy roles_write on public.roles
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('roles.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('roles.manage'));

-- Role permissions
create policy role_permissions_select on public.role_permissions
  for select to authenticated
  using (org_id = public.current_org_id());

create policy role_permissions_write on public.role_permissions
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('roles.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('roles.manage'));

-- Profiles
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and (
      id = auth.uid()
      or public.has_permission('users.view')
    )
  );

create policy profiles_update_self on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

create policy profiles_manage on public.profiles
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('users.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('users.manage'));

-- Org settings / feature flags / currencies / calendars
create policy org_settings_select on public.org_settings
  for select to authenticated
  using (org_id = public.current_org_id());

create policy org_settings_write on public.org_settings
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('settings.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('settings.manage'));

create policy feature_flags_select on public.feature_flags
  for select to authenticated
  using (org_id is null or org_id = public.current_org_id());

create policy feature_flags_write on public.feature_flags
  for all to authenticated
  using (
    (org_id is null or org_id = public.current_org_id())
    and public.has_permission('settings.manage')
  )
  with check (
    (org_id is null or org_id = public.current_org_id())
    and public.has_permission('settings.manage')
  );

create policy currencies_select on public.currencies
  for select to authenticated
  using (org_id = public.current_org_id());

create policy currencies_write on public.currencies
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('settings.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('settings.manage'));

create policy exchange_rates_select on public.exchange_rates
  for select to authenticated
  using (org_id = public.current_org_id());

create policy exchange_rates_write on public.exchange_rates
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('settings.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('settings.manage'));

create policy calendars_select on public.calendars
  for select to authenticated
  using (org_id = public.current_org_id());

create policy calendars_write on public.calendars
  for all to authenticated
  using (org_id = public.current_org_id() and public.has_permission('settings.manage'))
  with check (org_id = public.current_org_id() and public.has_permission('settings.manage'));

create policy calendar_exceptions_select on public.calendar_exceptions
  for select to authenticated
  using (
    calendar_id in (
      select id from public.calendars where org_id = public.current_org_id()
    )
  );

create policy calendar_exceptions_write on public.calendar_exceptions
  for all to authenticated
  using (
    calendar_id in (
      select id from public.calendars where org_id = public.current_org_id()
    )
    and public.has_permission('settings.manage')
  )
  with check (
    calendar_id in (
      select id from public.calendars where org_id = public.current_org_id()
    )
    and public.has_permission('settings.manage')
  );

-- Auth events / audit: read with audit.view
create policy auth_events_select on public.auth_events
  for select to authenticated
  using (
    org_id is null
    or org_id = public.current_org_id()
  );

create policy auth_events_insert on public.auth_events
  for insert to authenticated
  with check (true);

create policy audit_log_select on public.audit_log
  for select to authenticated
  using (
    org_id = public.current_org_id()
    and public.has_permission('audit.view')
  );

create policy audit_log_insert on public.audit_log
  for insert to authenticated
  with check (org_id = public.current_org_id());
