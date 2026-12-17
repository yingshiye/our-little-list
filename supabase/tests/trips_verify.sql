-- Run after 0006_spaces.sql. Expect two rows, RLS enabled, all four member policies,
-- the write trigger enabled, and no anon privileges on either table.
select c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  exists (select 1 from pg_attribute a
    where a.attrelid = c.oid and a.attname = 'space_id' and a.attnotnull) as space_required,
  array(select p.polname from pg_policy p where p.polrelid = c.oid order by p.polname) as policies,
  array(select t.tgname from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal and t.tgenabled = 'O') as triggers,
  exists (
    select 1 from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) privilege(name)
    where has_table_privilege('anon', c.oid, privilege.name)
  ) as anon_has_privileges
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relname in ('trips', 'trip_entries')
order by c.relname;
