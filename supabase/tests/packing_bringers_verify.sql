-- Run the entire script as postgres after 0006_spaces.sql. Expected result: PASS.
-- The fixture and all changes are rolled back.
begin;
do $check$
declare
  fixture_space uuid := gen_random_uuid();
  member_a uuid := gen_random_uuid();
  member_b uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  trip uuid := gen_random_uuid();
  packed uuid;
  saved jsonb;
begin
  insert into auth.users(id) values (member_a), (member_b), (outsider);
  insert into public.spaces(id, name, created_by) values (fixture_space, 'Trip fixture space', member_a);
  insert into public.space_members(space_id, user_id) values (fixture_space, member_a), (fixture_space, member_b);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', member_a::text, true);
  insert into public.trips(id, name, start_date, end_date, created_by)
    values (trip, 'Packing test', '2026-12-01', '2026-12-03', member_a);
  packed := (public.create_trip_packing_item(trip, 'Boots', array[member_a])->>'id')::uuid;
  update public.trip_packing_checks set checked = true where item_id = packed and member_id = member_a;
  if not found then raise exception 'New checks must be active by default'; end if;

  perform set_config('request.jwt.claim.sub', member_b::text, true);
  saved := public.edit_trip_packing_item(packed, p_bringers => array[member_a, member_b]);
  if saved->>'name' is distinct from 'Boots'
    or (saved->'checks' @> jsonb_build_array(
      jsonb_build_object('member_id', member_b, 'bringing', true, 'checked', false))) is distinct from true then
    raise exception 'Adding a new bringer must return an unchecked box and preserve the name';
  end if;

  perform public.edit_trip_packing_item(packed, p_bringers => array[member_b]);
  if not exists (select 1 from public.trip_packing_checks
    where item_id = packed and member_id = member_a and not bringing and checked) then
    raise exception 'Removing a bringer must keep their tick';
  end if;
  update public.trip_packing_checks set checked = false where item_id = packed and member_id = member_a;
  if found then raise exception 'A stale client can change an inactive box'; end if;

  saved := public.edit_trip_packing_item(packed, p_name => 'Hiking boots');
  if saved->>'name' is distinct from 'Hiking boots'
    or (select count(*) from public.trip_packing_checks where item_id = packed and bringing) <> 1
    or not exists (select 1 from public.trip_packing_checks where item_id = packed and member_id = member_b and bringing) then
    raise exception 'A name-only edit changed who brings the item';
  end if;

  saved := public.edit_trip_packing_item(packed, 'Trail boots', array[member_a, member_b]);
  if saved->>'name' is distinct from 'Trail boots'
    or (saved->'checks' @> jsonb_build_array(
      jsonb_build_object('member_id', member_a, 'bringing', true, 'checked', true))) is distinct from true then
    raise exception 'Combined rename and re-add did not save the name and restore the tick';
  end if;

  begin
    perform public.edit_trip_packing_item(packed, 'Invalid rename', array[]::uuid[]);
    raise exception 'An edit can leave an item with no bringers';
  exception when check_violation then null;
  end;
  begin
    perform public.edit_trip_packing_item(packed, p_bringers => array[member_a, member_a]);
    raise exception 'An edit can select a duplicate bringer';
  exception when check_violation then null;
  end;
  begin
    perform public.edit_trip_packing_item(packed, p_bringers => array[member_a, outsider]);
    raise exception 'An edit can select a nonmember as a bringer';
  exception when check_violation then null;
  end;
  begin
    perform public.edit_trip_packing_item(packed, '   ', array[member_a]);
    raise exception 'An edit can save a blank name';
  exception when check_violation then null;
  end;
  if (select name from public.trip_packing_items where id = packed) is distinct from 'Trail boots'
    or (select count(*) from public.trip_packing_checks where item_id = packed and bringing) <> 2 then
    raise exception 'A failed edit changed the name or bringers';
  end if;
  begin
    perform public.edit_trip_packing_item(gen_random_uuid(), p_name => 'Missing item');
    raise exception 'Editing a missing item succeeded';
  exception when no_data_found then null;
  end;

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  begin
    perform public.edit_trip_packing_item(packed, p_bringers => array[member_a]);
    raise exception 'A nonmember can edit a packing item';
  exception when no_data_found then null;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  begin
    perform public.edit_trip_packing_item(packed, p_bringers => array[member_a]);
    raise exception 'Anon can edit a packing item';
  exception when insufficient_privilege then null;
  end;
end;
$check$;
rollback;
select 'PASS' as result;
