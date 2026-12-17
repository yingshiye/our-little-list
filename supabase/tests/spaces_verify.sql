-- Run this query as postgres immediately before and after 0006_spaces.sql.
-- Compare the per-table row counts. After 0006, every business row should
-- have a space_id and belong to Space 1. The new space_members count should match
-- the legacy members count. Run the comparison before new writes.
create or replace function pg_temp.space_backfill_counts()
returns table(table_name text, row_count bigint, has_space_id boolean, outside_space_one bigint)
language plpgsql security invoker as $$
begin
  foreach table_name in array array[
    'members', 'profiles', 'lists', 'budgets', 'items', 'options', 'photos',
    'comments', 'reactions', 'trips', 'trip_entries', 'trip_todos',
    'trip_packing_items', 'trip_packing_checks', 'trip_expenses'
  ] loop
    select exists (
      select 1 from pg_attribute
      where attrelid = format('public.%I', table_name)::regclass
        and attname = 'space_id' and not attisdropped
    ) into has_space_id;
    if has_space_id then
      execute format('select count(*), count(*) filter (where space_id is distinct from $1) from public.%I', table_name)
        into row_count, outside_space_one using '00000000-0000-0000-0000-000000000001'::uuid;
    else
      execute format('select count(*) from public.%I', table_name) into row_count;
      outside_space_one := null;
    end if;
    return next;
  end loop;
  if to_regclass('public.space_members') is not null then
    table_name := 'space_members';
    has_space_id := true;
    select count(*), count(*) filter (where space_id is distinct from '00000000-0000-0000-0000-000000000001'::uuid)
      into row_count, outside_space_one from public.space_members;
    return next;
  end if;
end;
$$;

select * from pg_temp.space_backfill_counts() order by table_name;
