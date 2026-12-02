begin;

create table public.trip_todos (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  name text not null check (name ~ '[^[:space:]]'),
  done boolean not null default false,
  assignee_id uuid references public.members(user_id) on delete set null,
  created_by uuid not null references public.members(user_id),
  created_at timestamptz not null default now()
);

create table public.trip_packing_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  name text not null check (name ~ '[^[:space:]]'),
  created_by uuid not null references public.members(user_id),
  created_at timestamptz not null default now()
);

create table public.trip_packing_checks (
  item_id uuid not null references public.trip_packing_items(id) on delete cascade,
  member_id uuid not null references public.members(user_id),
  checked boolean not null default false,
  primary key (item_id, member_id)
);

create table public.trip_expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  name text not null check (name ~ '[^[:space:]]'),
  amount_usd numeric not null check (amount_usd >= 0 and amount_usd < 'Infinity'::numeric),
  created_by uuid not null references public.members(user_id),
  created_at timestamptz not null default now()
);

create index trip_todos_trip_idx on public.trip_todos(trip_id, id);
create index trip_packing_items_trip_idx on public.trip_packing_items(trip_id, id);
create index trip_expenses_trip_idx on public.trip_expenses(trip_id, id);

create function public.preserve_trip_list_identity() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'trip_packing_checks' then
    if (new.item_id, new.member_id) is distinct from (old.item_id, old.member_id) then
      raise exception 'Packing check identity is immutable' using errcode = '23514';
    end if;
  elsif (new.id, new.trip_id, new.created_by) is distinct from (old.id, old.trip_id, old.created_by) then
    raise exception 'Trip list item identity is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.preserve_trip_list_identity() from public, anon, authenticated;

do $policies$
declare
  relation regclass;
begin
  foreach relation in array array['public.trip_todos', 'public.trip_packing_items',
    'public.trip_packing_checks', 'public.trip_expenses']::regclass[]
  loop
    execute format('alter table %s enable row level security', relation);
    execute format('revoke all on %s from public, anon, authenticated', relation);
    execute format('grant select on %s to authenticated', relation);
    execute format('create trigger preserve_identity before update on %s for each row execute function public.preserve_trip_list_identity()', relation);
    execute format('create policy member_read on %s for select to authenticated using ((select public.is_member()))', relation);
    execute format('create policy member_update on %s for update to authenticated using ((select public.is_member())) with check ((select public.is_member()))', relation);
  end loop;

  foreach relation in array array['public.trip_todos', 'public.trip_packing_items', 'public.trip_expenses']::regclass[]
  loop
    execute format('grant delete on %s to authenticated', relation);
    execute format('create policy member_delete on %s for delete to authenticated using ((select public.is_member()))', relation);
  end loop;

  foreach relation in array array['public.trip_todos', 'public.trip_expenses']::regclass[]
  loop
    execute format('grant insert on %s to authenticated', relation);
    execute format('create policy member_insert on %s for insert to authenticated with check ((select public.is_member()) and created_by = (select auth.uid()))', relation);
  end loop;
end;
$policies$;

-- Only these fields are mutable via the API, including when an edit leaves them unchanged.
grant update (name, done, assignee_id) on public.trip_todos to authenticated;
grant update (name) on public.trip_packing_items to authenticated;
grant update (checked) on public.trip_packing_checks to authenticated;
grant update (name, amount_usd) on public.trip_expenses to authenticated;

-- Members create packing items and their boxes together through this function.
create function public.create_trip_packing_item(p_trip_id uuid, p_name text, p_bringers uuid[])
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  item public.trip_packing_items;
  boxes jsonb;
begin
  if not public.is_member() then
    raise exception 'Trip membership is required' using errcode = '42501';
  end if;
  if p_bringers is null or cardinality(p_bringers) not between 1 and 2 then
    raise exception 'Choose one or two bringers' using errcode = '23514';
  end if;

  insert into public.trip_packing_items(trip_id, name, created_by)
    values (p_trip_id, p_name, auth.uid()) returning * into item;

  with inserted as (
    insert into public.trip_packing_checks(item_id, member_id)
      select item.id, bringer from unnest(p_bringers) as bringer
      returning member_id, checked
  )
  select jsonb_agg(to_jsonb(inserted)) into boxes from inserted;

  return to_jsonb(item) || jsonb_build_object('checks', boxes);
end;
$$;
revoke all on function public.create_trip_packing_item(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.create_trip_packing_item(uuid, text, uuid[]) to authenticated;

commit;
