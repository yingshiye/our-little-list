begin;

create extension if not exists pgcrypto with schema extensions;

create table public.space_invites (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references public.spaces(id) on delete cascade,
  code_hash bytea not null unique check (octet_length(code_hash) = 32),
  created_by uuid references auth.users(id) on delete set null,
  expires_at timestamptz not null default (now() + interval '7 days'),
  redeemed_by uuid references auth.users(id) on delete set null,
  redeemed_at timestamptz,
  revoked_at timestamptz
);

create index space_invites_space_idx on public.space_invites(space_id);
create unique index space_invites_unspent_idx on public.space_invites(space_id)
  where redeemed_at is null and revoked_at is null;
create index spaces_creator_idx on public.spaces(created_by);

create table public.invite_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  attempted_at timestamptz not null default clock_timestamp(),
  succeeded boolean not null
);

create index invite_attempts_failed_idx on public.invite_attempts(user_id, attempted_at)
  where not succeeded;

alter table public.space_invites enable row level security;
alter table public.invite_attempts enable row level security;
revoke all on public.space_invites, public.invite_attempts
  from public, anon, authenticated, service_role;

create function public.require_verified_invite_user() returns uuid
language plpgsql set search_path = '' as $$
declare
  caller_id uuid := auth.uid();
begin
  if caller_id is null then
    raise exception 'Sign in to continue' using errcode = '28000';
  end if;
  if not exists (
    select 1 from auth.users where id = caller_id and email_confirmed_at is not null
  ) then
    raise exception 'Verify your email to continue' using errcode = 'IV001';
  end if;
  return caller_id;
end;
$$;

-- Remove this predicate and its calls when users can switch between spaces.
create function public.violates_single_space_rule(p_user_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.space_members where user_id = p_user_id);
$$;

create function public.create_space(p_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := public.require_verified_invite_user();
  space_name text := btrim(p_name);
  new_space_id uuid;
begin
  if space_name is null or char_length(space_name) not between 1 and 80 then
    raise exception 'Space name must be 1 to 80 characters' using errcode = 'IV002';
  end if;

  -- Serialize space creation and redemption for this account.
  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 7007));
  if public.violates_single_space_rule(caller_id) then
    raise exception 'You already belong to a space' using errcode = 'IV003';
  end if;
  if (select count(*) from public.spaces where created_by = caller_id) >= 3 then
    raise exception 'You have reached the space creation limit' using errcode = 'IV004';
  end if;

  insert into public.spaces(name, created_by) values (space_name, caller_id)
    returning id into new_space_id;
  insert into public.space_members(space_id, user_id, role) values (new_space_id, caller_id, 'owner');
  return new_space_id;
end;
$$;

create function public.create_invite(p_space_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := public.require_verified_invite_user();
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  alphabet_length constant integer := char_length(alphabet);
  member_limit integer;
  random_bytes bytea;
  byte_index integer;
  sample integer;
  invite_code text;
  new_invite_id uuid;
begin
  if not public.is_space_member(p_space_id) then
    raise exception 'Space membership is required' using errcode = '42501';
  end if;

  select max_members into member_limit from public.spaces where id = p_space_id for no key update;
  if (select count(*) from public.space_members where space_id = p_space_id) >= member_limit then
    raise exception 'This space is full' using errcode = 'IV005';
  end if;

  update public.space_invites set revoked_at = clock_timestamp()
    where space_id = p_space_id and redeemed_at is null and revoked_at is null;

  loop
    invite_code := '';
    while char_length(invite_code) < 8 loop
      random_bytes := extensions.gen_random_bytes(16);
      for byte_index in 0..15 loop
        sample := get_byte(random_bytes, byte_index);
        -- Discard the incomplete range so each character is equally likely.
        if sample < 256 - (256 % alphabet_length) then
          invite_code := invite_code || substr(alphabet, (sample % alphabet_length) + 1, 1);
          exit when char_length(invite_code) = 8;
        end if;
      end loop;
    end loop;

    insert into public.space_invites(space_id, code_hash, created_by)
      values (p_space_id, sha256(convert_to(invite_code, 'UTF8')), caller_id)
      on conflict (code_hash) do nothing
      returning id into new_invite_id;
    exit when new_invite_id is not null;
  end loop;

  return substr(invite_code, 1, 4) || '-' || substr(invite_code, 5, 4);
end;
$$;

create function public.redeem_invite(p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  caller_id uuid := public.require_verified_invite_user();
  window_start timestamptz;
  normalized_code text;
  target_invite_id uuid;
  target_space_id uuid;
  invite public.space_invites;
  member_limit integer;
  joined_space_id uuid;
begin
  -- Concurrent attempts by the same account must see earlier failures.
  perform pg_advisory_xact_lock(hashtextextended(caller_id::text, 7007));
  window_start := clock_timestamp() - interval '1 hour';
  if (select count(*) from public.invite_attempts
      where user_id = caller_id and not succeeded
        and attempted_at > window_start) >= 10 then
    raise exception 'Too many invite attempts' using errcode = 'IV006';
  end if;

  normalized_code := upper(replace(p_code, '-', '') collate pg_catalog."C");
  if char_length(normalized_code) = 8 and not public.violates_single_space_rule(caller_id) then
    select id, space_id into target_invite_id, target_space_id
      from public.space_invites where code_hash = sha256(convert_to(normalized_code, 'UTF8'));

    if found then
      -- Creation, revocation, and redemption all lock the space before its invites.
      select max_members into member_limit from public.spaces where id = target_space_id for no key update;
      select * into invite from public.space_invites where id = target_invite_id for update;
      if found and invite.redeemed_at is null and invite.revoked_at is null
          and invite.expires_at > clock_timestamp()
          and (select count(*) from public.space_members where space_id = target_space_id) < member_limit then
        -- The existing membership trigger also enforces capacity on the insert.
        insert into public.space_members(space_id, user_id) values (target_space_id, caller_id);
        update public.space_invites set redeemed_by = caller_id, redeemed_at = clock_timestamp()
          where id = target_invite_id;
        joined_space_id := target_space_id;
      end if;
    end if;
  end if;

  -- Returning normally keeps the failed attempt in the surrounding transaction.
  insert into public.invite_attempts(user_id, succeeded) values (caller_id, joined_space_id is not null);
  return joined_space_id;
end;
$$;

create function public.revoke_invite(p_space_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_verified_invite_user();
  if not public.is_space_member(p_space_id) then
    raise exception 'Space membership is required' using errcode = '42501';
  end if;

  perform 1 from public.spaces where id = p_space_id for no key update;
  update public.space_invites set revoked_at = clock_timestamp()
    where space_id = p_space_id and redeemed_at is null and revoked_at is null;
end;
$$;

revoke all on function public.require_verified_invite_user(), public.violates_single_space_rule(uuid),
  public.create_space(text), public.create_invite(uuid), public.redeem_invite(text), public.revoke_invite(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.create_space(text), public.create_invite(uuid),
  public.redeem_invite(text), public.revoke_invite(uuid) to authenticated;

commit;
