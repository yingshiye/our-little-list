-- Run after 0006_spaces.sql. Expect four rows with RLS true, preserve_identity enabled, and anon_access false.
-- Table              | Policies                                                   | Table grants       | Updatable columns
-- trip_expenses      | member_delete, member_insert, member_read, member_update    | SELECT INSERT DELETE | amount_usd name
-- trip_packing_checks| member_read, member_update                                  | SELECT               | checked
-- trip_packing_items | member_delete, member_read, member_update                   | SELECT DELETE        | name
-- trip_todos         | member_delete, member_insert, member_read, member_update    | SELECT INSERT DELETE | assignee_id done name
select c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  exists (select 1 from pg_attribute a
    where a.attrelid = c.oid and a.attname = 'space_id' and a.attnotnull) as space_required,
  exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'preserve_identity' and t.tgenabled = 'O') as identity_trigger,
  array(select p.polname from pg_policy p where p.polrelid = c.oid order by p.polname) as policies,
  array(select privilege.name from unnest(array['SELECT', 'INSERT', 'DELETE', 'UPDATE']) privilege(name)
    where has_table_privilege('authenticated', c.oid, privilege.name)) as member_table_grants,
  array(select a.attname from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    and has_column_privilege('authenticated', c.oid, a.attnum, 'UPDATE') order by a.attname) as updatable_columns,
  (has_any_column_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
    or has_table_privilege('anon', c.oid, 'DELETE, TRUNCATE, TRIGGER')) as anon_access
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('trip_todos', 'trip_packing_items', 'trip_packing_checks', 'trip_expenses')
order by c.relname;

-- Expect returns_jsonb = true, authenticated_execute = true, anon_execute = false.
select p.prorettype = 'jsonb'::regtype as returns_jsonb,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute
from pg_proc p
where p.oid = 'public.create_trip_packing_item(uuid,text,uuid[])'::regprocedure;
