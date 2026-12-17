-- Run after 0006_spaces.sql. Expect RLS true, table grants {SELECT},
-- updatable columns {checked}, and column_insert and anon_access both false.
-- The member_update policy should require bringing and membership in the row's space.
select c.relrowsecurity as rls_enabled,
  (select pg_get_expr(p.polqual, p.polrelid) from pg_policy p
    where p.polrelid = c.oid and p.polname = 'member_update') as update_filter,
  array(select privilege.name from unnest(array['SELECT', 'INSERT', 'DELETE', 'UPDATE']) privilege(name)
    where has_table_privilege('authenticated', c.oid, privilege.name)) as member_table_grants,
  array(select a.attname from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    and has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE') order by a.attname) as updatable_columns,
  has_any_column_privilege('authenticated', c.oid, 'INSERT') as column_insert,
  (has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
    or has_table_privilege('anon', c.oid, 'DELETE, TRUNCATE, TRIGGER')) as anon_access
from pg_class c
where c.oid = 'public.trip_packing_checks'::regclass;

-- Expect security_definer true, search_path "", authenticated_execute true, and public_execute and anon_execute false.
select p.prosecdef as security_definer, p.proconfig as settings,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute
from pg_proc p
where p.oid = 'public.edit_trip_packing_item(uuid,text,uuid[])'::regprocedure;
