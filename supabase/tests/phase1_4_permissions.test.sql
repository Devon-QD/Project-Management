-- pgTAP stubs for Phase 1.4 — run with: supabase test db
-- (Requires Docker + local Supabase. Skipped in no-Docker CI.)

begin;
select plan(6);

select has_function('public', 'has_permission', array['text', 'uuid'], 'has_permission exists');
select has_function('public', 'current_org_id', 'current_org_id exists');

select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'profiles' and policyname = 'profiles_select'
  ),
  'profiles_select RLS policy exists'
);

select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'roles'
  ),
  'roles has RLS policies'
);

select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'audit_log' and policyname = 'audit_log_select'
  ),
  'audit_log_select policy exists'
);

select ok(
  (select relrowsecurity from pg_class where relname = 'profiles'),
  'profiles has RLS enabled'
);

select * from finish();
rollback;
