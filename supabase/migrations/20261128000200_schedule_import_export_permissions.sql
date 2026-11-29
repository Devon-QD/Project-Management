-- Schedule interchange: granular schedule.import / schedule.export keys.
-- Live Postgres SoT uses the persistence-layer shape of role_permissions
-- (id, role_id, permission_key, scope, …) — not the earlier org_id catalogue DDL.
-- App boot also mergeMissingKeys() from ROLE_PERMISSION_MATRIX; this SQL seeds
-- existing DBs so grants exist before the next roles flush.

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
