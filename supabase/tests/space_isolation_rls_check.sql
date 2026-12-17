-- Run as postgres after 0006_spaces.sql. The final SELECT reports every check.
-- Fixtures, helper functions, role changes, and JWT settings are rolled back.
create or replace function pg_temp.space_isolation_rls_check()
returns table(check_no integer, description text, result text)
language plpgsql security invoker as $runner$
declare
  results text[] := '{}';
  descriptions text[] := '{}';
  u1 uuid := gen_random_uuid();
  u2 uuid := gen_random_uuid();
  u3 uuid := gen_random_uuid();
  u4 uuid := gen_random_uuid();
  u5 uuid := gen_random_uuid();
  space_a uuid := gen_random_uuid();
  space_b uuid := gen_random_uuid();
  list_a uuid := gen_random_uuid();
  item_a uuid := gen_random_uuid();
  trip_a uuid := gen_random_uuid();
  packing_a uuid := gen_random_uuid();
  list_b uuid := gen_random_uuid();
  item_b uuid := gen_random_uuid();
  trip_b uuid := gen_random_uuid();
  photo_base text := u1::text || '/' || item_a::text || '/abcdef';
  full_a text := photo_base || '-full.jpg';
  thumb_a text := photo_base || '-thumb.jpg';
  orphan_a text := photo_base || '-123456-full.jpg';
  orphan_u5 text := u5::text || '/' || item_a::text || '/123456-full.jpg';
  saved jsonb;
  actor uuid;
  condition text;
  statement text;
  fixture record;
  affected bigint;
  ok boolean;
  idx integer;
begin
  begin
    insert into auth.users(id) values (u1), (u2), (u3), (u4), (u5);
    insert into public.members(user_id) values (u1), (u2);
    insert into public.spaces(id, name, created_by) values (space_a, 'Space A', u1), (space_b, 'Space B', u3);
    insert into public.space_members(space_id, user_id) values (space_a, u1), (space_a, u2), (space_b, u3), (space_b, u4);
    insert into public.profiles(user_id, display_name, animal, color) values
      (u1, 'Alice', 'bunny', '#AA3366'), (u2, 'Ben', 'cat', '#112233'),
      (u3, 'Clara', 'dog', '#447788'), (u4, 'Dean', 'bear', '#996633');

    insert into public.lists(id, name, fx_cny_per_usd, created_by, space_id)
      values (list_a, 'A list', 7, u1, space_a), (list_b, 'B list', 7, u3, space_b);
    insert into public.budgets(list_id, user_id, amount_usd) values (list_a, u1, 100);
    insert into public.items(id, list_id, owner_id, name)
      values (item_a, list_a, u1, 'A item'), (item_b, list_b, u3, 'B item');
    insert into public.options(item_id, price, currency) values (item_a, 10, 'USD');
    insert into public.photos(item_id, owner_id, path_full, path_thumb, width, height)
      values (item_a, u1, full_a, thumb_a, 100, 100);
    insert into public.comments(item_id, author_id, body) values (item_a, u1, 'A comment');
    insert into public.reactions(item_id, user_id, emoji) values (item_a, u1, 'heart');

    insert into public.trips(id, name, start_date, end_date, created_by, space_id)
      values (trip_a, 'A trip', '2026-12-01', '2026-12-02', u1, space_a),
             (trip_b, 'B trip', '2026-12-01', '2026-12-02', u3, space_b);
    insert into public.trip_entries(trip_id, title, created_by) values (trip_a, 'A entry', u1);
    insert into public.trip_todos(trip_id, name, assignee_id, created_by) values (trip_a, 'A to-do', u2, u1);
    insert into public.trip_packing_items(id, trip_id, name, created_by) values (packing_a, trip_a, 'A packing item', u1);
    insert into public.trip_packing_checks(item_id, member_id) values (packing_a, u1);
    insert into public.trip_expenses(trip_id, name, amount_usd, created_by) values (trip_a, 'A expense', 10, u1);

    insert into storage.objects(bucket_id, name) values
      ('photos', full_a), ('photos', thumb_a), ('photos', orphan_a), ('photos', orphan_u5);

    -- Run a single assertion as the caller and roll back even an unexpected write.
    execute $helper$
      create function public._space_check(statement text, expected_codes text[] default '{}', expected_rows bigint default null)
      returns text language plpgsql security invoker as $body$
      declare
        affected bigint;
        outcome text;
      begin
        begin
          execute statement;
          get diagnostics affected = row_count;
          outcome := case
            when affected = expected_rows then 'PASS'
            else format('FAIL: affected %s rows', affected)
          end;
          raise exception using errcode = 'ZX002';
        exception
          when sqlstate 'ZX002' then return outcome;
          when others then
            return case when sqlstate = any(expected_codes) then 'PASS'
              else 'FAIL: ' || sqlstate || ': ' || sqlerrm end;
        end;
      end;
      $body$;
    $helper$;
    revoke all on function public._space_check(text, text[], bigint) from public;
    grant execute on function public._space_check(text, text[], bigint) to authenticated;

    descriptions := array_append(descriptions, 'A third member cannot join a full space.');
    results := array_append(results, public._space_check(
      format('insert into public.space_members(space_id, user_id) values (%L, %L)', space_a, u5), array['23514']));

    -- Supabase blocks direct DELETE on storage tables unless this setting is on.
    -- RLS still applies, so the storage delete checks below remain meaningful.
    perform set_config('storage.allow_delete_query', 'true', true);
    set local role authenticated;
    foreach actor in array array[u3, u5] loop
      perform set_config('request.jwt.claim.sub', actor::text, true);
      for fixture in
        select * from (values
          ('lists', 'name', format('insert into public.lists(name, fx_cny_per_usd, created_by, space_id) values (%L, 7, auth.uid(), %L)', 'Foreign list', space_a), '42501'),
          ('budgets', 'amount_usd', format('insert into public.budgets(list_id, user_id, amount_usd) values (%L, auth.uid(), 10)', list_a), '23503'),
          ('items', 'name', format('insert into public.items(list_id, owner_id, name) values (%L, auth.uid(), %L)', list_a, 'Foreign item'), '23503'),
          ('options', 'price', format('insert into public.options(item_id, price, currency) values (%L, 1, %L)', item_a, 'USD'), '23503'),
          ('photos', 'width', format('insert into public.photos(item_id, owner_id, path_full, path_thumb, width, height) values (%L, auth.uid(), %L, %L, 100, 100)',
            item_a, actor::text || '/' || item_a::text || '/456789-full.jpg', actor::text || '/' || item_a::text || '/456789-thumb.jpg'), '23503'),
          ('comments', 'body', format('insert into public.comments(item_id, author_id, body) values (%L, auth.uid(), %L)', item_a, 'Foreign comment'), '23503'),
          ('reactions', 'emoji', format('insert into public.reactions(item_id, user_id, emoji) values (%L, auth.uid(), %L)', item_a, 'love'), '23503'),
          ('trips', 'name', format('insert into public.trips(name, start_date, end_date, created_by, space_id) values (%L, %L, %L, auth.uid(), %L)', 'Foreign trip', '2026-12-01', '2026-12-02', space_a), '42501'),
          ('trip_entries', 'title', format('insert into public.trip_entries(trip_id, title, created_by) values (%L, %L, auth.uid())', trip_a, 'Foreign entry'), '23503'),
          ('trip_todos', 'name', format('insert into public.trip_todos(trip_id, name, created_by) values (%L, %L, auth.uid())', trip_a, 'Foreign to-do'), '23503'),
          ('trip_packing_items', 'name', format('insert into public.trip_packing_items(trip_id, name, created_by) values (%L, %L, auth.uid())', trip_a, 'Foreign packing item'), '42501'),
          ('trip_packing_checks', 'checked', format('insert into public.trip_packing_checks(item_id, member_id) values (%L, auth.uid())', packing_a), '42501'),
          ('trip_expenses', 'amount_usd', format('insert into public.trip_expenses(trip_id, name, amount_usd, created_by) values (%L, %L, 1, auth.uid())', trip_a, 'Foreign expense'), '23503'),
          ('spaces', 'name', format('insert into public.spaces(name, created_by) values (%L, auth.uid())', 'Unauthorized space'), '42501'),
          ('space_members', 'role', format('insert into public.space_members(space_id, user_id) values (%L, auth.uid())', space_a), '42501'),
          ('members', 'user_id', 'insert into public.members(user_id) values (auth.uid())', '42501'),
          ('profiles', 'display_name', format('insert into public.profiles(user_id, display_name, animal, color) values (%L, %L, %L, %L)', u1, 'Spoofed', 'cat', '#112233'), '42501')
        ) as tests(relation, column_name, insert_sql, insert_code)
      loop
        condition := case
          when fixture.relation = 'spaces' then format('id = %L', space_a)
          when fixture.relation in ('profiles', 'members') then format('user_id in (%L, %L)', u1, u2)
          else format('space_id = %L', space_a)
        end;
        descriptions := array_append(descriptions, format('User %s cannot read %s.',
          case when actor = u3 then 'B' else 'without a space' end, fixture.relation));
        statement := format('select 1 from public.%I where %s',
          fixture.relation, case when actor = u3 then condition else 'true' end);
        results := array_append(results, public._space_check(statement, expected_rows => 0));

        descriptions := array_append(descriptions, format('User %s cannot insert into A through %s.',
          case when actor = u3 then 'B' else 'without a space' end, fixture.relation));
        results := array_append(results, public._space_check(fixture.insert_sql, array[fixture.insert_code]));

        descriptions := array_append(descriptions, format('User %s cannot update A through %s.',
          case when actor = u3 then 'B' else 'without a space' end, fixture.relation));
        statement := format('update public.%I set %I = %I where %s',
          fixture.relation, fixture.column_name, fixture.column_name, condition);
        results := array_append(results, public._space_check(statement, array['42501'], 0));

        descriptions := array_append(descriptions, format('User %s cannot delete A through %s.',
          case when actor = u3 then 'B' else 'without a space' end, fixture.relation));
        results := array_append(results, public._space_check(
          format('delete from public.%I where %s', fixture.relation, condition), array['42501'], 0));
      end loop;

      descriptions := array_append(descriptions, 'Packing creation rejects a caller outside the trip space.');
      results := array_append(results, public._space_check(
        format('select public.create_trip_packing_item(%L, %L, array[%L::uuid])', trip_a, 'Foreign packing', u1), array['42501']));
      descriptions := array_append(descriptions, 'Packing editing hides a packing item from a caller outside its space.');
      results := array_append(results, public._space_check(
        format('select public.edit_trip_packing_item(%L, %L, array[%L::uuid])', packing_a, 'Foreign edit', u1), array['P0002']));
    end loop;

    descriptions := array_append(descriptions, 'A user without a space cannot upload to their own path.');
    results := array_append(results, public._space_check(
      format('insert into storage.objects(bucket_id, name) values (%L, %L)', 'photos', orphan_u5 || '-new'), array['42501']));
    descriptions := array_append(descriptions, 'A user without a space cannot default a top-level insert.');
    results := array_append(results, public._space_check(
      'insert into public.lists(name, fx_cny_per_usd, created_by) values (''No space'', 7, auth.uid())', array['42501', '23502']));
    descriptions := array_append(descriptions, 'A user without a space can still write and read their own profile.');
    insert into public.profiles(user_id, display_name, animal, color) values (u5, 'Ellis', 'dog', '#112233');
    update public.profiles set display_name = 'Ellis Updated' where user_id = u5;
    results := array_append(results, case when found and (select count(*) from public.profiles) = 1 then 'PASS'
      else 'FAIL: self profile' end);
    descriptions := array_append(descriptions, 'An uploader can read and delete their own orphan without a space.');
    ok := exists(select 1 from storage.objects where bucket_id = 'photos' and name = orphan_u5);
    delete from storage.objects where bucket_id = 'photos' and name = orphan_u5;
    results := array_append(results, case when ok and found then 'PASS' else 'FAIL: own orphan' end);

    perform set_config('request.jwt.claim.sub', u3::text, true);
    descriptions := array_append(descriptions, 'B cannot read or delete the full or thumbnail object from A.');
    ok := not exists (select 1 from storage.objects where bucket_id = 'photos' and name in (full_a, thumb_a));
    delete from storage.objects where bucket_id = 'photos' and name in (full_a, thumb_a);
    get diagnostics affected = row_count;
    results := array_append(results, case when ok and affected = 0 then 'PASS' else 'FAIL: foreign photo visible or deleted' end);

    descriptions := array_append(descriptions, 'B cannot upload under an A user path.');
    results := array_append(results, public._space_check(
      format('insert into storage.objects(bucket_id, name) values (%L, %L)', 'photos', orphan_a || '-new'), array['42501']));

    descriptions := array_append(descriptions, 'B can read B and cannot relabel its own list or trip with A space_id.');
    ok := exists (select 1 from public.lists where id = list_b) and exists (select 1 from public.trips where id = trip_b);
    results := array_append(results, case when ok
      and public._space_check(format('update public.lists set space_id = %L where id = %L', space_a, list_b), array['23514']) = 'PASS'
      and public._space_check(format('update public.trips set space_id = %L where id = %L', space_a, trip_b), array['23514']) = 'PASS'
      then 'PASS' else 'FAIL: B visibility or immutable space_id' end);

    descriptions := array_append(descriptions, 'B cannot spoof a child space on insert or change it on update.');
    results := array_append(results, case when
      public._space_check(format('insert into public.options(item_id, space_id, price, currency) values (%L, %L, 1, %L)', item_b, space_a, 'USD'), array['23514']) = 'PASS'
      and public._space_check(format('update public.items set space_id = %L where id = %L', space_a, item_b), array['23514']) = 'PASS'
      and public._space_check(format('update public.items set list_id = %L where id = %L', list_a, item_b), array['23503']) = 'PASS'
      then 'PASS' else 'FAIL: child space or foreign parent' end);

    descriptions := array_append(descriptions, 'A same-space packing call cannot assign a bringer from another space.');
    results := array_append(results, public._space_check(
      format('select public.create_trip_packing_item(%L, %L, array[%L::uuid])', trip_b, 'Foreign bringer', u1), array['23503']));

    perform set_config('request.jwt.claim.sub', u1::text, true);
    descriptions := array_append(descriptions, 'A uploader can read both photo objects and an unregistered own upload.');
    results := array_append(results, case when (
      select count(*) from storage.objects where bucket_id = 'photos' and name in (full_a, thumb_a, orphan_a)
    ) = 3 then 'PASS' else 'FAIL: uploader cannot read the objects' end);

    descriptions := array_append(descriptions, 'A photo object cannot be moved or overwritten through UPDATE.');
    results := array_append(results, public._space_check(
      format('update storage.objects set name = %L where bucket_id = %L and name = %L', full_a || '-moved', 'photos', full_a),
      array['42501'], 0));

    descriptions := array_append(descriptions, 'A sole membership supplies the legacy list and trip defaults.');
    insert into public.lists(name, fx_cny_per_usd, created_by) values ('Default list', 7, u1)
      returning space_id = space_a into ok;
    insert into public.trips(name, start_date, end_date, created_by)
      values ('Default trip', '2026-12-01', '2026-12-02', u1) returning to_jsonb(trips) into saved;
    results := array_append(results, case when ok and (saved->>'space_id')::uuid = space_a then 'PASS'
      else 'FAIL: default space' end);

    descriptions := array_append(descriptions, 'A can read a co-member profile and edit its own rows.');
    update public.items set name = 'Updated A item' where id = item_a;
    ok := found and exists (select 1 from public.profiles where user_id = u2);
    update public.budgets set amount_usd = 120 where list_id = list_a and user_id = u1;
    ok := ok and found;
    update public.profiles set display_name = 'Alice Updated' where user_id = u1;
    results := array_append(results, case when ok and found then 'PASS' else 'FAIL: own update or co-member profile' end);

    descriptions := array_append(descriptions, 'A packing edit rejects bringers from another space.');
    results := array_append(results, public._space_check(
      format('select public.edit_trip_packing_item(%L, p_bringers => array[%L::uuid])', packing_a, u3), array['23514']));

    perform set_config('request.jwt.claim.sub', u2::text, true);
    descriptions := array_append(descriptions, 'A co-member can read A full and thumbnail objects, with orphan access reserved to the uploader.');
    results := array_append(results, case when (
      select count(*) from storage.objects where bucket_id = 'photos' and name in (full_a, thumb_a)
    ) = 2 and not exists (
      select 1 from storage.objects where bucket_id = 'photos' and name = orphan_a
    ) then 'PASS' else 'FAIL: co-member object access' end);

    descriptions := array_append(descriptions, 'A co-member cannot delete even a visible photo owned by the other member.');
    results := array_append(results, public._space_check(
      format('delete from storage.objects where bucket_id = %L and name in (%L, %L)', 'photos', full_a, thumb_a), expected_rows => 0));

    descriptions := array_append(descriptions, 'A co-member can read shared data and write their own shopping rows.');
    insert into public.budgets(list_id, user_id, amount_usd) values (list_a, u2, 50);
    insert into public.comments(item_id, author_id, body) values (item_a, u2, 'Shared comment');
    insert into public.reactions(item_id, user_id, emoji) values (item_a, u2, 'heart');
    delete from public.reactions where item_id = item_a and user_id = u2;
    ok := found and exists (select 1 from public.items where id = item_a and name = 'Updated A item')
      and exists (select 1 from public.budgets where list_id = list_a and user_id = u1 and amount_usd = 120)
      and exists (select 1 from public.profiles where user_id = u1 and display_name = 'Alice Updated');
    results := array_append(results, case when ok then 'PASS' else 'FAIL: shared read or own write' end);

    descriptions := array_append(descriptions, 'A co-member cannot edit another member''s item, budget, or profile.');
    results := array_append(results, case when
      public._space_check(format('update public.items set name = %L where id = %L', 'Unauthorized', item_a), expected_rows => 0) = 'PASS'
      and public._space_check(format('update public.budgets set amount_usd = 1 where list_id = %L and user_id = %L', list_a, u1), expected_rows => 0) = 'PASS'
      and public._space_check(format('update public.profiles set display_name = %L where user_id = %L', 'Unauthorized', u1), expected_rows => 0) = 'PASS'
      then 'PASS' else 'FAIL: another member''s row was editable' end);

    descriptions := array_append(descriptions, 'A co-member keeps shared trip editing and packing permissions.');
    update public.trip_entries set title = 'Shared itinerary' where trip_id = trip_a;
    ok := found;
    saved := public.create_trip_packing_item(trip_a, 'Co-member packing', array[u1, u2]);
    saved := public.edit_trip_packing_item((saved->>'id')::uuid, 'Shared packing', array[u2]);
    results := array_append(results, case when ok and saved->>'name' = 'Shared packing'
      and (saved->'checks' @> jsonb_build_array(jsonb_build_object('member_id', u2, 'bringing', true)))
      then 'PASS' else 'FAIL: shared trip write' end);

    reset role;
    update public.spaces set max_members = 3 where id = space_b;
    insert into public.space_members(space_id, user_id) values (space_b, u1);
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', u1::text, true);
    descriptions := array_append(descriptions, 'Raising max_members allows a third member and a multi-space user needs an explicit space.');
    results := array_append(results, case when public.is_space_member(space_b) and public.current_space_id() is null
      and public._space_check('insert into public.lists(name, fx_cny_per_usd, created_by) values (''Ambiguous'', 7, auth.uid())', array['42501', '23502']) = 'PASS'
      and public._space_check('insert into public.trips(name, start_date, end_date, created_by) values (''Ambiguous'', ''2026-12-01'', ''2026-12-02'', auth.uid())', array['42501', '23502']) = 'PASS'
      and public._space_check(format('insert into public.lists(name, fx_cny_per_usd, created_by, space_id) values (%L, 7, auth.uid(), %L)', 'Explicit space', space_b), expected_rows => 1) = 'PASS'
      then 'PASS' else 'FAIL: configurable capacity or multi-space default' end);

    raise exception using errcode = 'ZX001', message = 'Space checks complete; discard fixtures';
  exception
    when sqlstate 'ZX001' then null;
    when others then
      if cardinality(descriptions) > cardinality(results) then
        results := array_append(results, 'FAIL: ' || sqlstate || ': ' || sqlerrm);
      end if;
      descriptions := array_append(descriptions, 'Fixture setup and remaining checks completed.');
      results := array_append(results, 'FAIL: ' || sqlstate || ': ' || sqlerrm);
  end;

  for idx in 1..cardinality(descriptions) loop
    check_no := idx;
    description := descriptions[idx];
    result := results[idx];
    return next;
  end loop;
end;
$runner$;

select * from pg_temp.space_isolation_rls_check() order by check_no;
