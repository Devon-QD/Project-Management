-- Phase 1.1 seed — default org, system roles, permission matrix,
-- currencies (TTD base + USD), company calendar + TT holidays 2026.
-- Safe to re-run only on empty DB (uses fixed UUIDs).

-- Fixed IDs for local/demo reproducibility
-- org: 00000000-0000-4000-8000-000000000001

do $$
declare
  v_org_id uuid := '00000000-0000-4000-8000-000000000001';
  v_admin uuid := '00000000-0000-4000-8000-000000000011';
  v_pm uuid := '00000000-0000-4000-8000-000000000012';
  v_proc uuid := '00000000-0000-4000-8000-000000000013';
  v_site uuid := '00000000-0000-4000-8000-000000000014';
  v_viewer uuid := '00000000-0000-4000-8000-000000000015';
  v_cal uuid := '00000000-0000-4000-8000-000000000021';
  r record;
  perm text;
  actions text[];
begin
  insert into public.organizations (id, name, base_currency, timezone, settings)
  values (
    v_org_id,
    'PM-TU Demo',
    'TTD',
    'America/Port_of_Spain',
    jsonb_build_object(
      'date_format', 'DD/MM/YYYY',
      'week_starts', 'monday',
      'locale', 'en-TT'
    )
  )
  on conflict (id) do nothing;

  insert into public.roles (id, org_id, name, description, is_system, require_mfa) values
    (v_admin, v_org_id, 'Admin', 'Full system access', true, true),
    (v_pm, v_org_id, 'Project Manager', 'Plan and run projects', true, false),
    (v_proc, v_org_id, 'Procurement Officer', 'Buy materials across projects', true, false),
    (v_site, v_org_id, 'Site Staff', 'Field updates and daily logs', true, false),
    (v_viewer, v_org_id, 'Viewer', 'Read-only visibility', true, false)
  on conflict (org_id, name) do nothing;

  -- Permission catalogue helpers (module.action)
  -- Admin: all keys with scope all
  for perm in
    select unnest(array[
      'projects.view','projects.create','projects.edit','projects.delete','projects.export','projects.manage',
      'tasks.view','tasks.create','tasks.edit','tasks.delete','tasks.approve','tasks.export','tasks.manage',
      'schedule.view','schedule.create','schedule.edit','schedule.delete','schedule.import','schedule.export','schedule.manage',
      'directory.view','directory.create','directory.edit','directory.delete','directory.manage',
      'procurement.view','procurement.create','procurement.edit','procurement.delete','procurement.approve','procurement.export','procurement.manage',
      'budget.view','budget.create','budget.edit','budget.delete','budget.export','budget.manage',
      'documents.view','documents.create','documents.edit','documents.delete','documents.approve','documents.manage',
      'field.view','field.create','field.edit','field.delete','field.manage',
      'rfis.view','rfis.create','rfis.edit','rfis.delete','rfis.approve','rfis.manage',
      'submittals.view','submittals.create','submittals.edit','submittals.delete','submittals.approve','submittals.manage',
      'change_orders.view','change_orders.create','change_orders.edit','change_orders.delete','change_orders.approve','change_orders.manage',
      'punch.view','punch.create','punch.edit','punch.delete','punch.manage',
      'meetings.view','meetings.create','meetings.edit','meetings.delete','meetings.manage',
      'reports.view','reports.export','reports.manage',
      'automations.view','automations.create','automations.edit','automations.delete','automations.manage',
      'users.view','users.create','users.edit','users.delete','users.manage',
      'roles.view','roles.create','roles.edit','roles.delete','roles.manage',
      'audit.view','audit.export','audit.manage',
      'settings.view','settings.edit','settings.manage',
      'email_settings.manage',
      'integrations.view','integrations.manage'
    ])
  loop
    insert into public.role_permissions (org_id, role_id, permission_key, scope)
    values (v_org_id, v_admin, perm, 'all')
    on conflict (role_id, permission_key) do nothing;
  end loop;

  -- Project Manager
  foreach perm in array array[
    'projects.view','projects.create','projects.edit','projects.export',
    'tasks.view','tasks.create','tasks.edit','tasks.delete','tasks.export','tasks.manage',
    'schedule.view','schedule.create','schedule.edit','schedule.delete','schedule.import','schedule.export','schedule.manage',
    'directory.view','directory.delete',
    'procurement.view','procurement.create','procurement.approve',
    'budget.view','budget.edit','budget.export',
    'documents.view','documents.create','documents.edit','documents.delete','documents.approve','documents.manage',
    'field.view','field.create','field.edit','field.delete','field.manage',
    'rfis.view','rfis.create','rfis.edit','rfis.delete','rfis.approve','rfis.manage',
    'submittals.view','submittals.create','submittals.edit','submittals.delete','submittals.approve','submittals.manage',
    'change_orders.view','change_orders.create','change_orders.edit','change_orders.approve',
    'punch.view','punch.create','punch.edit','punch.delete','punch.manage',
    'meetings.view','meetings.create','meetings.edit','meetings.delete','meetings.manage',
    'reports.view','reports.export'
  ]
  loop
    insert into public.role_permissions (org_id, role_id, permission_key, scope, max_amount_base)
    values (
      v_org_id,
      v_pm,
      perm,
      'project',
      case when perm in ('procurement.approve', 'change_orders.approve') then 50000 else null end
    )
    on conflict (role_id, permission_key) do nothing;
  end loop;

  -- Procurement Officer
  foreach perm in array array[
    'projects.view',
    'tasks.view','schedule.view',
    'directory.view','directory.create','directory.edit','directory.delete','directory.manage',
    'procurement.view','procurement.create','procurement.edit','procurement.delete','procurement.approve','procurement.export','procurement.manage',
    'budget.view','budget.edit','budget.export',
    'documents.view','documents.create',
    'field.view',
    'rfis.view','submittals.view','change_orders.view','punch.view','meetings.view',
    'reports.view','reports.export'
  ]
  loop
    insert into public.role_permissions (org_id, role_id, permission_key, scope)
    values (v_org_id, v_proc, perm, 'all')
    on conflict (role_id, permission_key) do nothing;
  end loop;

  -- Site Staff
  foreach perm in array array[
    'projects.view',
    'tasks.view','tasks.create','tasks.edit',
    'schedule.view',
    'directory.view',
    'procurement.view',
    'documents.view','documents.create',
    'field.view','field.create','field.edit',
    'rfis.view','rfis.create',
    'submittals.view','submittals.create',
    'change_orders.view',
    'punch.view','punch.create','punch.edit',
    'meetings.view'
  ]
  loop
    insert into public.role_permissions (org_id, role_id, permission_key, scope)
    values (
      v_org_id,
      v_site,
      perm,
      case when perm in ('tasks.edit','field.edit') then 'own' else 'project' end
    )
    on conflict (role_id, permission_key) do nothing;
  end loop;

  -- Viewer
  foreach perm in array array[
    'projects.view','projects.export',
    'tasks.view','schedule.view','schedule.export',
    'directory.view',
    'procurement.view',
    'budget.view',
    'documents.view',
    'field.view',
    'rfis.view','submittals.view','change_orders.view','punch.view','meetings.view',
    'reports.view','reports.export'
  ]
  loop
    insert into public.role_permissions (org_id, role_id, permission_key, scope)
    values (v_org_id, v_viewer, perm, 'all')
    on conflict (role_id, permission_key) do nothing;
  end loop;

  insert into public.currencies (org_id, code, name, symbol, is_active, is_base) values
    (v_org_id, 'TTD', 'Trinidad and Tobago Dollar', 'TT$', true, true),
    (v_org_id, 'USD', 'US Dollar', 'US$', true, false)
  on conflict (org_id, code) do nothing;

  insert into public.exchange_rates (org_id, from_currency, to_currency, rate, effective_on)
  values (v_org_id, 'USD', 'TTD', 6.78000000, date '2026-01-01')
  on conflict do nothing;

  insert into public.calendars (id, org_id, name, is_default, work_week, hours_per_day, timezone)
  values (v_cal, v_org_id, 'Trinidad & Tobago company calendar', true, '{1,2,3,4,5}', 8, 'America/Port_of_Spain')
  on conflict (org_id, name) do nothing;

  -- Fixed TT public holidays 2026 (+ placeholders for movable feasts)
  insert into public.calendar_exceptions (org_id, calendar_id, exception_date, name, is_working) values
    (v_org_id, v_cal, '2026-01-01', 'New Year''s Day', false),
    (v_org_id, v_cal, '2026-02-16', 'Carnival Monday', false),
    (v_org_id, v_cal, '2026-02-17', 'Carnival Tuesday', false),
    (v_org_id, v_cal, '2026-03-30', 'Spiritual Baptist Liberation Day', false),
    (v_org_id, v_cal, '2026-04-03', 'Good Friday', false),
    (v_org_id, v_cal, '2026-04-06', 'Easter Monday', false),
    (v_org_id, v_cal, '2026-05-30', 'Indian Arrival Day', false),
    (v_org_id, v_cal, '2026-06-04', 'Corpus Christi', false),
    (v_org_id, v_cal, '2026-06-19', 'Labour Day', false),
    (v_org_id, v_cal, '2026-08-01', 'Emancipation Day', false),
    (v_org_id, v_cal, '2026-08-31', 'Independence Day', false),
    (v_org_id, v_cal, '2026-09-24', 'Republic Day', false),
    (v_org_id, v_cal, '2026-11-08', 'Divali', false),
    (v_org_id, v_cal, '2026-12-25', 'Christmas Day', false),
    (v_org_id, v_cal, '2026-12-26', 'Boxing Day', false)
  on conflict (calendar_id, exception_date) do nothing;

  insert into public.org_settings (org_id, key, value) values
    (v_org_id, 'health_thresholds', jsonb_build_object(
      'at_risk_days', 1,
      'delayed_days', 10,
      'at_risk_cost_pct', 0,
      'delayed_cost_pct', 5,
      'spi_cpi_at_risk_min', 0.90
    )),
    (v_org_id, 'auth', jsonb_build_object(
      'lockout_attempts', 5,
      'lockout_minutes', 15,
      'idle_timeout_minutes', 30,
      'password_min_length', 12
    ))
  on conflict (org_id, key) do nothing;
end $$;
