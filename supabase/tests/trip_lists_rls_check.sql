-- Run the entire script as postgres after 0006_spaces.sql. Expected result: PASS.
-- All fixtures are transactional. The checks switch roles to exercise actual RLS.
begin;
do $check$
declare
  fixture_space uuid := gen_random_uuid();
  member_a uuid := gen_random_uuid();
  member_b uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  trip_a uuid := gen_random_uuid();
  trip_b uuid := gen_random_uuid();
  todo uuid := gen_random_uuid();
  expense uuid := gen_random_uuid();
  packed uuid;
  shared_item jsonb;
  relation text;
  affected bigint;
begin
  insert into auth.users(id) values (member_a), (member_b), (outsider);
  insert into public.spaces(id, name, created_by) values (fixture_space, 'Trip fixture space', member_a);
  insert into public.space_members(space_id, user_id) values (fixture_space, member_a), (fixture_space, member_b);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', member_a::text, true);
  insert into public.trips(id, name, start_date, end_date, created_by)
    values (trip_a, 'A trip', '2026-12-01', '2026-12-03', member_a),
           (trip_b, 'B trip', '2026-12-04', '2026-12-05', member_a);
  insert into public.trip_todos(id, trip_id, name, assignee_id, created_by)
    values (todo, trip_a, 'Passes', member_b, member_a);
  insert into public.trip_expenses(id, trip_id, name, amount_usd, created_by)
    values (expense, trip_a, 'Parking', 9.25, member_a);

  shared_item := public.create_trip_packing_item(trip_a, 'Boots', array[member_a, member_b]);
  packed := (shared_item->>'id')::uuid;
  if jsonb_array_length(shared_item->'checks') is distinct from 2 then
    raise exception 'Packing returned an incomplete item';
  end if;

  begin
    insert into public.trip_todos(trip_id, name, created_by) values (trip_a, 'Spoofed', member_b);
    raise exception 'A can impersonate B when creating a to-do';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.trip_expenses(trip_id, name, amount_usd, created_by) values (trip_a, 'Spoofed', 0, member_b);
    raise exception 'A can impersonate B when creating an expense';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.trip_todos set assignee_id = outsider where id = todo;
    raise exception 'A can assign work to a nonmember';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.create_trip_packing_item(trip_a, 'Invalid bringer', array[member_a, outsider]);
    raise exception 'A can select a nonmember as a bringer';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.create_trip_packing_item(trip_a, 'Duplicate bringer', array[member_a, member_a]);
    raise exception 'A can select a duplicate bringer';
  exception when unique_violation then null;
  end;
  begin
    perform public.create_trip_packing_item(trip_a, 'No bringers', array[]::uuid[]);
    raise exception 'A can create packing with no bringers';
  exception when check_violation then null;
  end;
  if (select count(*) from public.trip_packing_items where trip_id = trip_a) <> 1 then
    raise exception 'Failed creation left a packing item behind';
  end if;
  begin
    insert into public.trip_packing_items(trip_id, name, created_by) values (trip_a, 'No boxes', member_a);
    raise exception 'A can bypass atomic packing creation';
  exception when insufficient_privilege then null;
  end;

  update public.trip_packing_checks set checked = true where item_id = packed and member_id = member_b;
  if not found then raise exception 'A cannot tick B box'; end if;

  perform set_config('request.jwt.claim.sub', member_b::text, true);
  update public.trip_packing_checks set checked = true where item_id = packed and member_id = member_a;
  if not found then raise exception 'B cannot tick A box'; end if;
  if (select count(*) from public.trip_packing_checks where item_id = packed and checked) <> 2 then
    raise exception 'Separate ticks did not survive';
  end if;
  begin
    update public.trip_packing_checks set item_id = gen_random_uuid() where item_id = packed;
    raise exception 'B can move packing checks';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.trip_packing_checks set member_id = member_a where item_id = packed and member_id = member_b;
    raise exception 'B can reassign a packing check';
  exception when insufficient_privilege then null;
  end;

  update public.trip_todos set name = 'Parks', done = true where id = todo;
  if not found then raise exception 'B cannot edit A to-do'; end if;
  update public.trip_packing_items set name = 'Hiking boots' where id = packed;
  if not found then raise exception 'B cannot rename A packing item'; end if;
  update public.trip_expenses set amount_usd = 10.50 where id = expense;
  if not found then raise exception 'B cannot edit A expense'; end if;
  foreach relation in array array['trip_todos', 'trip_packing_items', 'trip_expenses'] loop
    begin
      execute format('update public.%I set created_by = $1 where trip_id = $2', relation) using member_b, trip_a;
      raise exception 'B can change created_by on %', relation;
    exception when insufficient_privilege then null;
    end;
    begin
      execute format('update public.%I set trip_id = $1 where trip_id = $2', relation) using trip_b, trip_a;
      raise exception 'B can move rows between trips on %', relation;
    exception when insufficient_privilege then null;
    end;
  end loop;

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  foreach relation in array array['trip_todos', 'trip_packing_items', 'trip_packing_checks', 'trip_expenses'] loop
    execute format('select count(*) from public.%I', relation) into affected;
    if affected <> 0 then raise exception 'Nonmember can read %', relation; end if;
    if relation = 'trip_packing_checks' then
      update public.trip_packing_checks set checked = false where item_id = packed;
      if found then raise exception 'Nonmember can tick a packing item'; end if;
    else
      execute format('update public.%I set name = $1 where trip_id = $2', relation) using 'Outsider', trip_a;
      get diagnostics affected = row_count;
      if affected <> 0 then raise exception 'Nonmember can edit %', relation; end if;
      execute format('delete from public.%I where trip_id = $1', relation) using trip_a;
      get diagnostics affected = row_count;
      if affected <> 0 then raise exception 'Nonmember can delete %', relation; end if;
    end if;
  end loop;
  begin
    insert into public.trip_todos(trip_id, name, created_by) values (trip_a, 'Outsider', member_a);
    raise exception 'Nonmember can insert a to-do';
  exception when foreign_key_violation then null;
  end;
  begin
    insert into public.trip_expenses(trip_id, name, amount_usd, created_by) values (trip_a, 'Outsider', 0, member_a);
    raise exception 'Nonmember can insert an expense';
  exception when foreign_key_violation then null;
  end;
  begin
    perform public.create_trip_packing_item(trip_a, 'Outsider', array[member_a]);
    raise exception 'Nonmember can create a packing item';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  foreach relation in array array['trip_todos', 'trip_packing_items', 'trip_packing_checks', 'trip_expenses'] loop
    begin
      execute format('select 1 from public.%I', relation);
      raise exception 'Anon can read %', relation;
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    perform public.create_trip_packing_item(trip_a, 'Anonymous', array[member_a]);
    raise exception 'Anon can call packing creation';
  exception when insufficient_privilege then null;
  end;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', member_b::text, true);
  delete from public.trip_todos where id = todo;
  if not found then raise exception 'B cannot delete A to-do'; end if;
  delete from public.trip_packing_items where id = packed;
  if not found or exists(select 1 from public.trip_packing_checks where item_id = packed) then
    raise exception 'B cannot delete A packing item and cascade to its checks';
  end if;
  delete from public.trip_expenses where id = expense;
  if not found then raise exception 'B cannot delete A expense'; end if;

  insert into public.trip_todos(id, trip_id, name, created_by) values (todo, trip_b, 'B to-do', member_b);
  insert into public.trip_expenses(id, trip_id, name, amount_usd, created_by) values (expense, trip_b, 'B expense', 0, member_b);
  packed := (public.create_trip_packing_item(trip_b, 'B packing', array[member_b])->>'id')::uuid;
  perform set_config('request.jwt.claim.sub', member_a::text, true);
  if (select count(*) from public.trip_packing_checks where item_id = packed and member_id = member_b) <> 1 then
    raise exception 'Single-person packing did not create one box';
  end if;
  delete from public.trips where id = trip_b;
  if not found
    or exists(select 1 from public.trip_todos where id = todo)
    or exists(select 1 from public.trip_expenses where id = expense)
    or exists(select 1 from public.trip_packing_items where id = packed)
    or exists(select 1 from public.trip_packing_checks where item_id = packed) then
    raise exception 'Trip deletion left its list rows behind';
  end if;
end;
$check$;
rollback;
select 'PASS' as result;
