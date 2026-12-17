-- Run as postgres after 0007_invites.sql. The final SELECT reports every check.
-- Fixtures, the assertion helper, role changes, and JWT settings are rolled back.
create or replace function pg_temp.space_invites_rls_check()
returns table(check_no integer, description text, result text)
language plpgsql security invoker as $runner$
declare
  descriptions text[] := '{}';
  results text[] := '{}';
  owner_a uuid := gen_random_uuid();
  owner_b uuid := gen_random_uuid();
  joiner uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  unverified uuid := gen_random_uuid();
  rate_limited_user uuid := gen_random_uuid();
  capped_user uuid := gen_random_uuid();
  space_a uuid;
  space_b uuid;
  list_a uuid := gen_random_uuid();
  list_b uuid := gen_random_uuid();
  expired_code text;
  replaced_code text;
  revoked_code text;
  code_a text;
  code_b text;
  joined_space_id uuid;
  failure_results boolean[];
  fixture record;
  attempt_no integer;
  idx integer;
  blocked boolean;
  ok boolean;
begin
  begin
    insert into auth.users(id, email_confirmed_at)
      select id, clock_timestamp()
      from unnest(array[owner_a, owner_b, joiner, outsider, rate_limited_user, capped_user]) as fixture_users(id);
    insert into auth.users(id) values (unverified);

    -- Mirror the isolation runner and undo any unexpectedly successful write.
    execute $helper$
      create function public._space_check(statement text, expected_code text)
      returns boolean language plpgsql security invoker as $body$
      begin
        begin
          execute statement;
          raise exception using errcode = 'ZX002';
        exception
          when sqlstate 'ZX002' then return false;
          when others then return sqlstate = expected_code;
        end;
      end;
      $body$;
    $helper$;
    revoke all on function public._space_check(text, text) from public;
    grant execute on function public._space_check(text, text) to authenticated;

    set local role authenticated;
    perform set_config('request.jwt.claim.sub', owner_a::text, true);
    descriptions := array_append(descriptions, 'A verified caller creates a trimmed space and becomes its owner.');
    space_a := public.create_space('  Space A  ');
    results := array_append(results, case when
      exists (select 1 from public.spaces where id = space_a and name = 'Space A' and created_by = owner_a)
      and exists (
        select 1 from public.space_members where space_id = space_a and user_id = owner_a and role = 'owner'
      ) then 'PASS' else 'FAIL: space or owner membership missing' end);
    expired_code := public.create_invite(space_a);

    perform set_config('request.jwt.claim.sub', owner_b::text, true);
    space_b := public.create_space('Space B');
    revoked_code := public.create_invite(space_b);
    perform public.revoke_invite(space_b);
    code_b := public.create_invite(space_b);

    reset role;
    update public.space_invites set expires_at = clock_timestamp() - interval '1 minute'
      where space_id = space_a;
    insert into public.lists(id, name, fx_cny_per_usd, created_by, space_id)
      values (list_a, 'A list', 7, owner_a, space_a), (list_b, 'B list', 7, owner_b, space_b);
    insert into public.spaces(name, created_by)
      select 'Previously created space', capped_user from generate_series(1, 3);

    set local role authenticated;
    perform set_config('request.jwt.claim.sub', owner_a::text, true);
    descriptions := array_append(descriptions, 'Even space members cannot write directly or read invite and attempt tables.');
    ok := true;
    for fixture in
      select * from (values
        ('spaces', 'name', 'insert into public.spaces(name) values (''Direct space'')'),
        ('space_members', 'role',
          format('insert into public.space_members(space_id, user_id) values (%L, %L)', space_a, outsider)),
        ('space_invites', 'expires_at',
          format('insert into public.space_invites(space_id, code_hash, created_by) values (%L, sha256(convert_to(gen_random_uuid()::text, ''UTF8'')), auth.uid())', space_b)),
        ('invite_attempts', 'succeeded', 'insert into public.invite_attempts(user_id, succeeded) values (auth.uid(), false)')
      ) as checks(relation, column_name, insert_sql)
    loop
      if not public._space_check(fixture.insert_sql, '42501')
          or not public._space_check(
            format('update public.%I set %I = %I', fixture.relation, fixture.column_name, fixture.column_name), '42501')
          or not public._space_check(format('delete from public.%I', fixture.relation), '42501') then
        ok := false;
      end if;
    end loop;
    results := array_append(results, case when ok
      and public._space_check('select * from public.space_invites', '42501')
      and public._space_check('select * from public.invite_attempts', '42501')
      then 'PASS' else 'FAIL: direct table access was available' end);

    descriptions := array_append(descriptions, 'Anonymous callers have no execute privilege on the invite RPCs.');
    results := array_append(results, case when
      not has_function_privilege('anon', 'public.create_space(text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.create_invite(uuid)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.redeem_invite(text)', 'EXECUTE')
      and not has_function_privilege('anon', 'public.revoke_invite(uuid)', 'EXECUTE')
      then 'PASS' else 'FAIL: anonymous RPC access' end);

    descriptions := array_append(descriptions, 'An unverified caller cannot use any of the four RPCs.');
    perform set_config('request.jwt.claim.sub', unverified::text, true);
    results := array_append(results, case when
      public._space_check('select public.create_space(''Unverified space'')', 'IV001')
      and public._space_check('select public.redeem_invite(null)', 'IV001')
      and public._space_check(format('select public.create_invite(%L)', space_a), 'IV001')
      and public._space_check(format('select public.revoke_invite(%L)', space_a), 'IV001')
      then 'PASS' else 'FAIL: email verification was not enforced' end);

    descriptions := array_append(descriptions, 'A nonmember cannot create or revoke another space''s invite.');
    perform set_config('request.jwt.claim.sub', outsider::text, true);
    results := array_append(results, case when
      public._space_check(format('select public.create_invite(%L)', space_a), '42501')
      and public._space_check(format('select public.revoke_invite(%L)', space_a), '42501')
      then 'PASS' else 'FAIL: invite management was available to a nonmember' end);

    descriptions := array_append(descriptions, 'Space names and the three-space creation limit are enforced.');
    perform set_config('request.jwt.claim.sub', capped_user::text, true);
    results := array_append(results, case when
      public._space_check('select public.create_space(''   '')', 'IV002')
      and public._space_check('select public.create_space(repeat(''a'', 81))', 'IV002')
      and public._space_check('select public.create_space(''Fourth space'')', 'IV004')
      then 'PASS' else 'FAIL: name or creation limit was not enforced' end);

    descriptions := array_append(descriptions, 'Expired and revoked invite codes fail.');
    perform set_config('request.jwt.claim.sub', outsider::text, true);
    failure_results := array[
      public.redeem_invite(expired_code) is null,
      public.redeem_invite(revoked_code) is null
    ];
    results := array_append(results, case when true = all(failure_results)
      then 'PASS' else 'FAIL: an expired or revoked invite was redeemed' end);

    perform set_config('request.jwt.claim.sub', owner_a::text, true);
    replaced_code := public.create_invite(space_a);
    code_a := public.create_invite(space_a);

    descriptions := array_append(descriptions, 'A replacement invite invalidates the previous code.');
    perform set_config('request.jwt.claim.sub', outsider::text, true);
    ok := public.redeem_invite(replaced_code) is null;
    results := array_append(results, case when ok then 'PASS' else 'FAIL: previous invite was redeemed' end);

    descriptions := array_append(descriptions, 'Only the SHA-256 hash of the canonical code is stored, with a seven-day expiry.');
    reset role;
    results := array_append(results, case when
      code_a collate pg_catalog."C" ~ '^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$'
      and exists (
        select 1 from public.space_invites as invite
        where space_id = space_a and revoked_at is null
          and code_hash = sha256(convert_to(replace(code_a, '-', ''), 'UTF8'))
          and expires_at = now() + interval '7 days'
          and strpos(to_jsonb(invite)::text, code_a) = 0
          and strpos(to_jsonb(invite)::text, replace(code_a, '-', '')) = 0
      ) then 'PASS' else 'FAIL: code format, storage, or expiry differed' end);

    descriptions := array_append(descriptions, 'An invite cannot be redeemed or created while its space is full.');
    update public.spaces set max_members = 1 where id = space_b;
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', owner_b::text, true);
    ok := public._space_check(format('select public.create_invite(%L)', space_b), 'IV005');
    perform set_config('request.jwt.claim.sub', outsider::text, true);
    failure_results := array_append(failure_results, public.redeem_invite(code_b) is null);
    results := array_append(results, case when ok and failure_results[3]
      then 'PASS' else 'FAIL: a full space accepted invite creation or redemption' end);
    reset role;
    update public.spaces set max_members = 2 where id = space_b;

    descriptions := array_append(descriptions, 'The code can be redeemed once, regardless of letter case or hyphens.');
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', joiner::text, true);
    joined_space_id := public.redeem_invite(lower(replace(code_a, '-', '') collate pg_catalog."C"));
    -- Unfill the space for the second attempt so only the used code can deny it.
    reset role;
    update public.spaces set max_members = 3 where id = space_a;
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', outsider::text, true);
    failure_results := array_append(failure_results, public.redeem_invite(code_a) is null);
    results := array_append(results, case when joined_space_id = space_a and failure_results[4]
      then 'PASS' else 'FAIL: normalized redemption or single-use check failed' end);

    descriptions := array_append(descriptions, 'A user with a space cannot redeem another invite or create another space.');
    perform set_config('request.jwt.claim.sub', joiner::text, true);
    failure_results := array_append(failure_results, public.redeem_invite(code_b) is null);
    results := array_append(results, case when failure_results[5]
      and public._space_check('select public.create_space(''Second space'')', 'IV003')
      then 'PASS' else 'FAIL: the single-space rule was not enforced' end);

    descriptions := array_append(descriptions, 'Invalid, expired, revoked, full, used, and already-member redemptions all return null.');
    perform set_config('request.jwt.claim.sub', outsider::text, true);
    failure_results := array_append(failure_results, public.redeem_invite('0000-0000') is null);
    results := array_append(results, case when true = all(failure_results)
      then 'PASS' else 'FAIL: redemption failure results differed' end);

    descriptions := array_append(descriptions, 'The new member can read the joined space, roster, and data only.');
    perform set_config('request.jwt.claim.sub', joiner::text, true);
    results := array_append(results, case when
      public.current_space_id() = space_a
      and exists (select 1 from public.spaces where id = space_a)
      and not exists (select 1 from public.spaces where id <> space_a)
      and (select count(*) from public.space_members where space_id = space_a) = 2
      and not exists (select 1 from public.space_members where space_id <> space_a)
      and exists (select 1 from public.lists where id = list_a)
      and not exists (select 1 from public.lists where id = list_b)
      then 'PASS' else 'FAIL: joined or foreign data visibility differed' end);

    descriptions := array_append(descriptions, 'Ten persisted failures block a correct code until a failure ages out.');
    perform set_config('request.jwt.claim.sub', rate_limited_user::text, true);
    ok := true;
    for attempt_no in 1..10 loop
      if public.redeem_invite('0000-0000') is not null then
        ok := false;
      end if;
    end loop;
    begin
      perform public.redeem_invite(code_b);
      blocked := false;
    exception when sqlstate 'IV006' then
      blocked := true;
    end;

    reset role;
    ok := ok and blocked and (
      select count(*) = 10 and count(*) filter (where not succeeded) = 10
      from public.invite_attempts where user_id = rate_limited_user
    );
    -- Age out the earliest failure and check that the valid code still works.
    update public.invite_attempts set attempted_at = clock_timestamp() - interval '61 minutes'
      where ctid = (
        select ctid from public.invite_attempts where user_id = rate_limited_user
          order by attempted_at limit 1
      );
    set local role authenticated;
    perform set_config('request.jwt.claim.sub', rate_limited_user::text, true);
    joined_space_id := public.redeem_invite(code_b);
    reset role;
    results := array_append(results, case when ok and joined_space_id = space_b
      and (select count(*) from public.invite_attempts where user_id = rate_limited_user and succeeded) = 1
      then 'PASS' else 'FAIL: failure persistence, rate limit, or recovery differed' end);

    raise exception using errcode = 'ZX001', message = 'Invite checks complete; discard fixtures';
  exception
    when sqlstate 'ZX001' then null;
    when others then
      if cardinality(descriptions) = cardinality(results) then
        descriptions := array_append(descriptions, 'Fixture setup and remaining checks completed.');
      end if;
      results := array_append(results, 'FAIL: unexpected SQLSTATE ' || sqlstate);
  end;

  for idx in 1..cardinality(descriptions) loop
    check_no := idx;
    description := descriptions[idx];
    result := results[idx];
    return next;
  end loop;
end;
$runner$;

select * from pg_temp.space_invites_rls_check() order by check_no;
