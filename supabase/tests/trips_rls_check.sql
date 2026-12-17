-- Run the complete script as postgres after 0006_spaces.sql. Expected result: PASS.
-- Use disposable fixtures and roll back all writes. Roles exercise actual RLS.
begin;
do $check$
declare
  fixture_space uuid := gen_random_uuid();
  member_a uuid := gen_random_uuid();
  member_b uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  trip_a uuid := gen_random_uuid();
  trip_b uuid := gen_random_uuid();
  entry_a uuid := gen_random_uuid();
  entry_b uuid := gen_random_uuid();
  stay_a uuid := gen_random_uuid();
  prev_updated timestamptz;
begin
  insert into auth.users(id) values (member_a), (member_b), (outsider);
  insert into public.spaces(id, name, created_by) values (fixture_space, 'Trip fixture space', member_a);
  insert into public.space_members(space_id, user_id) values (fixture_space, member_a), (fixture_space, member_b);

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', member_a::text, true);
  insert into public.trips(id, name, start_date, end_date, created_by)
    values (trip_a, 'A trip', '2026-12-01', '2027-01-29', member_a);
  insert into public.trip_entries(id, trip_id, title, day_number, created_by)
    values (entry_a, trip_a, 'A entry', 60, member_a);
  insert into public.trip_entries(id, trip_id, title, day_number, is_stay, end_day_number, created_by)
    values (stay_a, trip_a, 'A stay', 59, true, 60, member_a);
  select updated_at into strict prev_updated from public.trip_entries where id = entry_a;

  begin
    insert into public.trips(name, start_date, end_date, created_by)
      values ('Spoofed', '2026-12-01', '2026-12-01', member_b);
    raise exception 'Member can impersonate another trip creator';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.trip_entries(trip_id, title, created_by) values (trip_a, 'Spoofed', member_b);
    raise exception 'Member can impersonate another entry creator';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.trips(name, start_date, end_date, created_by)
      values ('Too long', '2026-12-01', '2027-01-30', member_a);
    raise exception 'Trip accepted a 61-day range';
  exception when check_violation then null;
  end;
  begin
    insert into public.trip_entries(trip_id, title, end_day_number, created_by)
      values (trip_a, 'Non-stay with checkout', 1, member_a);
    raise exception 'Ordinary entry accepted a checkout day';
  exception when check_violation then null;
  end;
  begin
    insert into public.trip_entries(trip_id, title, day_number, is_stay, end_day_number, created_by)
      values (trip_a, 'Reversed stay', 4, true, 3, member_a);
    raise exception 'Stay accepted a checkout before check-in';
  exception when check_violation then null;
  end;
  begin
    update public.trip_entries set link = 'javascript:alert(1)' where id = entry_a;
    raise exception 'Entry accepted a non-HTTP link';
  exception when check_violation then null;
  end;

  perform set_config('request.jwt.claim.sub', member_b::text, true);
  update public.trips set end_date = start_date where id = trip_a;
  if not found then raise exception 'B cannot edit A trip'; end if;
  update public.trip_entries set title = 'B edited A entry', updated_at = '2000-01-01' where id = entry_a;
  if not found then raise exception 'B cannot edit A entry'; end if;
  if not exists(select 1 from public.trip_entries where id = entry_a and updated_at > prev_updated and day_number = 60) then
    raise exception 'Timestamp did not advance or shortening the trip altered its entry';
  end if;
  begin
    update public.trips set created_by = member_b where id = trip_a;
    raise exception 'B can change A trip creator';
  exception when check_violation then null;
  end;
  begin
    update public.trip_entries set created_by = member_b where id = entry_a;
    raise exception 'B can change A entry creator';
  exception when check_violation then null;
  end;
  delete from public.trip_entries where id = entry_a;
  if not found then raise exception 'B cannot delete A entry'; end if;
  delete from public.trips where id = trip_a;
  if not found or exists(select 1 from public.trip_entries where id = stay_a) then
    raise exception 'B cannot delete A trip and cascade to its stay';
  end if;

  insert into public.trips(id, name, start_date, end_date, created_by)
    values (trip_b, 'B trip', '2026-12-01', '2026-12-01', member_b);
  insert into public.trip_entries(id, trip_id, title, created_by) values (entry_b, trip_b, 'B entry', member_b);

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  if exists(select 1 from public.trips) or exists(select 1 from public.trip_entries) then
    raise exception 'Authenticated nonmember can read shared trips';
  end if;
  update public.trips set name = 'Outsider' where id = trip_b;
  if found then raise exception 'Nonmember can edit a trip'; end if;
  update public.trip_entries set title = 'Outsider' where id = entry_b;
  if found then raise exception 'Nonmember can edit an entry'; end if;
  delete from public.trip_entries where id = entry_b;
  if found then raise exception 'Nonmember can delete an entry'; end if;
  delete from public.trips where id = trip_b;
  if found then raise exception 'Nonmember can delete a trip'; end if;
  begin
    insert into public.trips(name, start_date, end_date, created_by)
      values ('Outsider', '2026-12-01', '2026-12-01', member_b);
    raise exception 'Nonmember can create a trip';
  exception when insufficient_privilege or not_null_violation then null;
  end;
  begin
    insert into public.trip_entries(trip_id, title, created_by) values (trip_b, 'Outsider', member_b);
    raise exception 'Nonmember can create an entry';
  exception when foreign_key_violation then null;
  end;

  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  begin
    perform 1 from public.trips;
    raise exception 'Anon has SELECT access to trips';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.trip_entries;
    raise exception 'Anon has SELECT access to trip_entries';
  exception when insufficient_privilege then null;
  end;

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', member_a::text, true);
  update public.trips set name = 'A edited B trip' where id = trip_b;
  if not found then raise exception 'A cannot edit B trip'; end if;
  update public.trip_entries set title = 'A edited B entry' where id = entry_b;
  if not found then raise exception 'A cannot edit B entry'; end if;
  delete from public.trip_entries where id = entry_b;
  if not found then raise exception 'A cannot delete B entry'; end if;
  delete from public.trips where id = trip_b;
  if not found then raise exception 'A cannot delete B trip'; end if;
end;
$check$;
rollback;
select 'PASS' as result;
