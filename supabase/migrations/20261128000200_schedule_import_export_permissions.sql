-- Schedule interchange: granular schedule.import / schedule.export keys.
-- Works on both shapes of role_permissions:
-- - the app's own (text ids: id, role_id, permission_key, scope, …). App boot
--   also mergeMissingKeys() from ROLE_PERMISSION_MATRIX; this SQL seeds
--   existing DBs so grants exist before the next roles flush;
-- - the catalogue in this folder (uuid ids and a required org_id).

do $$
begin
  if (
    select data_type from information_schema.columns
    where table_schema = 'public' and table_name = 'role_permissions' and column_name = 'id'
  ) = 'uuid' then
    -- Schedule managers get both keys; Viewer keeps read-side export.
    insert into public.role_permissions (org_id, role_id, permission_key, scope)
    select rp.org_id, rp.role_id, k.key, rp.scope
    from public.role_permissions rp
    cross join (values ('schedule.import'), ('schedule.export')) as k (key)
    where rp.permission_key = 'schedule.manage'
      and rp.deleted_at is null
      and not exists (
        select 1 from public.role_permissions x
        where x.role_id = rp.role_id and x.permission_key = k.key
      );
    insert into public.role_permissions (org_id, role_id, permission_key, scope)
    select r.org_id, r.id, 'schedule.export', 'all'
    from public.roles r
    where r.name = 'Viewer'
      and not exists (
        select 1 from public.role_permissions x
        where x.role_id = r.id and x.permission_key = 'schedule.export'
      );
    return;
  end if;

  -- Import: same roles that already manage the schedule.
  insert into public.role_permissions (id, role_id, permission_key, scope, max_amount_base)
  select
    rp.role_id || ':schedule.import',
    rp.role_id,
    'schedule.import',
    rp.scope,
    null
  from public.role_permissions rp
  where rp.permission_key = 'schedule.manage'
  on conflict (id) do nothing;

  -- Export: schedule managers keep export.
  insert into public.role_permissions (id, role_id, permission_key, scope, max_amount_base)
  select
    rp.role_id || ':schedule.export',
    rp.role_id,
    'schedule.export',
    rp.scope,
    null
  from public.role_permissions rp
  where rp.permission_key = 'schedule.manage'
  on conflict (id) do nothing;

  -- Viewer keeps read-side export (aligned with projects.export / reports.export).
  insert into public.role_permissions (id, role_id, permission_key, scope, max_amount_base)
  select
    r.id || ':schedule.export',
    r.id,
    'schedule.export',
    'all',
    null
  from public.roles r
  where r.id = '00000000-0000-4000-8000-000000000015'
     or r.name = 'Viewer'
  on conflict (id) do nothing;
end $$;
