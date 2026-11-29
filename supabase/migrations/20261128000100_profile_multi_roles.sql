-- Multi-role: a profile may hold several org roles (OR semantics for grants).
-- profiles.role_id remains the primary/display role (Admin preferred).

create table public.profile_roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  role_id uuid not null references public.roles (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  created_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  updated_by uuid,
  deleted_at timestamptz,
  version int not null default 1,
  unique (profile_id, role_id)
);

create index profile_roles_org_id_idx on public.profile_roles (org_id);
create index profile_roles_profile_id_idx on public.profile_roles (profile_id);
create index profile_roles_role_id_idx on public.profile_roles (role_id);

create trigger profile_roles_set_updated_at
before update on public.profile_roles
for each row execute function public.set_updated_at();

create trigger profile_roles_audit
after insert or update on public.profile_roles
for each row execute function public.audit_row_change();

-- Backfill: every existing primary role becomes a membership row.
insert into public.profile_roles (org_id, profile_id, role_id, created_by, updated_by)
select p.org_id, p.id, p.role_id, p.created_by, p.updated_by
from public.profiles p
where p.deleted_at is null
on conflict (profile_id, role_id) do nothing;

alter table public.profile_roles enable row level security;

create policy profile_roles_select on public.profile_roles
for select to authenticated
using (org_id = public.current_org_id());

create policy profile_roles_manage on public.profile_roles
for all to authenticated
using (public.has_permission('users.edit') or public.has_permission('users.manage'))
with check (public.has_permission('users.edit') or public.has_permission('users.manage'));

-- Permission check ORs across all active profile_roles (Admin still short-circuits).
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
  v_scope text;
  v_is_admin boolean;
begin
  if auth.uid() is null then
    return false;
  end if;

  if not exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.deleted_at is null
      and p.status = 'active'
  ) then
    return false;
  end if;

  select exists (
    select 1
    from public.profile_roles pr
    join public.roles r on r.id = pr.role_id
    where pr.profile_id = auth.uid()
      and pr.deleted_at is null
      and r.deleted_at is null
      and r.name = 'Admin'
  ) into v_is_admin;

  if not v_is_admin then
    -- Legacy single-role profiles that have not been backfilled yet.
    select exists (
      select 1
      from public.profiles p
      join public.roles r on r.id = p.role_id
      where p.id = auth.uid()
        and p.deleted_at is null
        and r.name = 'Admin'
    ) into v_is_admin;
  end if;

  if v_is_admin then
    return true;
  end if;

  select rp.scope into v_scope
  from public.role_permissions rp
  where rp.deleted_at is null
    and rp.permission_key = p_key
    and (
      rp.role_id in (
        select pr.role_id
        from public.profile_roles pr
        where pr.profile_id = auth.uid()
          and pr.deleted_at is null
      )
      or rp.role_id = (
        select p.role_id
        from public.profiles p
        where p.id = auth.uid()
          and p.deleted_at is null
      )
    )
  order by case rp.scope when 'all' then 2 when 'project' then 1 else 0 end desc
  limit 1;

  if v_scope is null then
    return false;
  end if;

  if v_scope = 'all' or p_project_id is null then
    return true;
  end if;

  return exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.org_id = public.current_org_id()
  );
end;
$$;

grant execute on function public.has_permission(text, uuid) to authenticated;
