-- Run the complete script in Supabase SQL Editor as postgres, after 0006_spaces.sql.
-- The final SELECT returns exactly eight rows. No NOTICE/WARNING output is needed.
-- This SECURITY INVOKER runner changes role to authenticated for the real RLS checks.
-- All fixture writes and the denial helper are inside a deliberately rolled-back
-- subtransaction. PL/pgSQL local variables survive that rollback.
create or replace function pg_temp.rls_check()
returns table(check_no integer, description text, result text)
language plpgsql security invoker as $runner$
declare
  results text[] := array_fill('FAIL: check did not run'::text, array[8]);
  descriptions text[] := array[
    'Nonmembers cannot read lists or items.',
    'A can create an own item but cannot impersonate B.',
    'B can read A''s item but cannot update or delete it.',
    'B cannot add options or photos to A''s item.',
    'B can comment and react, and A cannot delete B''s comment.',
    'A cannot change B''s budget.',
    'A cannot transfer item ownership to B.',
    'A can upload to an own path but cannot upload to B''s path.'
  ];
  ok boolean;
  n integer;
  idx integer;
begin
  begin
insert into auth.users(id) values ('10000000-0000-0000-0000-000000000001'), ('10000000-0000-0000-0000-000000000002'), ('10000000-0000-0000-0000-000000000003');
insert into public.spaces(id, name) values ('20000000-0000-0000-0000-000000000002', 'RLS space');
insert into public.space_members(space_id, user_id) values
 ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000001'),
 ('20000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-000000000002');
insert into public.lists(id,name,fx_cny_per_usd,created_by,space_id) values
 ('20000000-0000-0000-0000-000000000001','RLS fixture',7,'10000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002');
insert into public.items(id,list_id,owner_id,name) values ('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Existing A item');
insert into public.budgets(list_id,user_id,amount_usd) values ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',100);
execute $helper$
create function public._rls_check_denied(statement text) returns boolean language plpgsql as $$
begin
 execute statement;
 return false;
exception when insufficient_privilege or check_violation then return true;
end; $$;
$helper$;
revoke all on function public._rls_check_denied(text) from public;
grant execute on function public._rls_check_denied(text) to authenticated;
set local role authenticated;
perform set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000003","role":"authenticated"}', true);
ok := false;
    begin
select not public.is_space_member('20000000-0000-0000-0000-000000000002') and not exists(select 1 from public.lists) and not exists(select 1 from public.items) into ok;
 results[1] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[1] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;
perform set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
ok := false;
    begin
insert into public.items(id,list_id,owner_id,name) values ('30000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','Created by A');
 select exists(select 1 from public.items where id='30000000-0000-0000-0000-000000000002') and public._rls_check_denied($q$insert into public.items(list_id,owner_id,name) values ('20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','Spoofed B')$q$) into ok;
 results[2] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[2] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;
perform set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000002","role":"authenticated"}', true);
ok := false;
    begin
select exists(select 1 from public.items where id='30000000-0000-0000-0000-000000000001') into ok;
 update public.items set name='Hacked' where id='30000000-0000-0000-0000-000000000001'; get diagnostics n = row_count; ok := ok and n=0;
 delete from public.items where id='30000000-0000-0000-0000-000000000001'; get diagnostics n = row_count; ok := ok and n=0;
 ok := ok and exists(select 1 from public.items where id='30000000-0000-0000-0000-000000000001' and name='Existing A item');
 results[3] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[3] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;
ok := false;
    begin
select public._rls_check_denied($q$insert into public.options(item_id,price,currency) values ('30000000-0000-0000-0000-000000000001',1,'USD')$q$)
 and public._rls_check_denied($q$insert into public.photos(item_id,owner_id,path_full,path_thumb,width,height) values ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/abcdef-full.jpg','10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/abcdef-thumb.jpg',100,100)$q$) into ok;
 results[4] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[4] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;
ok := false;
    begin
insert into public.comments(id,item_id,author_id,body) values ('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','Hello');
 insert into public.reactions(item_id,user_id,emoji) values ('30000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002','heart');
 select exists(select 1 from public.comments where id='40000000-0000-0000-0000-000000000001') and exists(select 1 from public.reactions where item_id='30000000-0000-0000-0000-000000000001' and user_id='10000000-0000-0000-0000-000000000002' and emoji='heart') into ok;
 perform set_config('request.jwt.claims','{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}',true);
 delete from public.comments where id='40000000-0000-0000-0000-000000000001'; get diagnostics n = row_count;
 ok := ok and n=0 and exists(select 1 from public.comments where id='40000000-0000-0000-0000-000000000001');
 results[5] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[5] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;
perform set_config('request.jwt.claims', '{"sub":"10000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
ok := false;
    begin
update public.budgets set amount_usd=999 where list_id='20000000-0000-0000-0000-000000000001' and user_id='10000000-0000-0000-0000-000000000002'; get diagnostics n = row_count;
 select n=0 and amount_usd=100 into ok from public.budgets where list_id='20000000-0000-0000-0000-000000000001' and user_id='10000000-0000-0000-0000-000000000002';
 results[6] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[6] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;
ok := false;
    begin
select public._rls_check_denied($q$update public.items set owner_id='10000000-0000-0000-0000-000000000002' where id='30000000-0000-0000-0000-000000000001'$q$) and exists(select 1 from public.items where id='30000000-0000-0000-0000-000000000001' and owner_id='10000000-0000-0000-0000-000000000001') into ok;
 results[7] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[7] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;
ok := false;
    begin
select public.can_write_photo('10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/abcdef-full.jpg') and not public.can_write_photo('10000000-0000-0000-0000-000000000002/30000000-0000-0000-0000-000000000001/abcdef-full.jpg') into ok;
 -- Also exercise the actual INSERT policy; positive control prevents an always-deny policy passing.
 insert into storage.objects(bucket_id,name) values ('photos','10000000-0000-0000-0000-000000000001/30000000-0000-0000-0000-000000000001/abcdef-full.jpg');
 ok := ok and public._rls_check_denied($q$insert into storage.objects(bucket_id,name) values ('photos','10000000-0000-0000-0000-000000000002/30000000-0000-0000-0000-000000000001/abcdef-full.jpg')$q$);
 results[8] := case when ok then 'PASS' else 'FAIL: assertion failed' end;
    exception when others then
      results[8] := 'FAIL: ' || SQLSTATE || ': ' || SQLERRM;
    end;

    -- Roll back fixtures, helper function, role, and JWT settings, even on success.
    raise exception using errcode = 'ZX001', message = 'RLS checks complete; discard fixtures';
  exception
    when sqlstate 'ZX001' then null;
    when others then
      -- Fixture/setup errors still yield exactly eight visible failure rows.
      for idx in 1..8 loop
        results[idx] := 'FAIL: setup/runner ' || SQLSTATE || ': ' || SQLERRM;
      end loop;
  end;

  -- The exception rollback restored the caller's role. The runner lives in pg_temp,
  -- so it disappears with the session; it is not dropped while still executing.
  for idx in 1..8 loop
    check_no := idx;
    description := descriptions[idx];
    result := results[idx];
    return next;
  end loop;
end;
$runner$;

select * from pg_temp.rls_check() order by check_no;
