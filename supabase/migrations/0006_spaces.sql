-- Keep the legacy members table and is_member() definition for operator reference and
-- rollback planning and for the old frontend during deployment. Restrict the legacy
-- directory to current Space 1 co-members and retire the legacy RPC grant. The new
-- membership table authorizes all access. The legacy objects can be dropped once
-- the old frontend is retired.
begin;

create table public.spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  max_members integer not null default 2 check (max_members > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.space_members (
  space_id uuid not null references public.spaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member',
  created_at timestamptz not null default now(),
  primary key (space_id, user_id)
);

create index space_members_user_idx on public.space_members(user_id, space_id);

create function public.enforce_space_member_limit() returns trigger
language plpgsql set search_path = '' as $$
declare
  member_limit integer;
begin
  if tg_op = 'UPDATE' then
    if new.space_id = old.space_id then
      return new;
    end if;
  end if;

  -- Serialize joins to the same space. Writing the parent also prevents joins
  -- using an older snapshot at repeatable read from both claiming the last seat.
  update public.spaces set max_members = max_members where id = new.space_id
    returning max_members into member_limit;

  if (select count(*) from public.space_members
      where space_id = new.space_id and user_id <> new.user_id) >= member_limit then
    raise exception 'Space has reached its member limit' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_space_member_limit() from public, anon, authenticated;

create trigger enforce_space_member_limit before insert or update of space_id on public.space_members
  for each row execute function public.enforce_space_member_limit();

create function public.is_space_member(p_space_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.space_members
    where space_id = p_space_id and user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_space_member(uuid) from public, anon, authenticated, service_role;
grant execute on function public.is_space_member(uuid) to authenticated;

alter table public.spaces enable row level security;
alter table public.space_members enable row level security;
revoke all on public.spaces, public.space_members from public, anon, authenticated;
grant select on public.spaces, public.space_members to authenticated;
create policy member_read on public.spaces for select to authenticated
  using (public.is_space_member(id));
create policy member_read on public.space_members for select to authenticated
  using (public.is_space_member(space_id));

insert into public.spaces(id, name, created_by)
values ('00000000-0000-0000-0000-000000000001', 'Space 1',
  (select user_id from public.members order by created_at, user_id limit 1));
insert into public.space_members(space_id, user_id, created_at)
select '00000000-0000-0000-0000-000000000001', user_id, created_at from public.members;

-- A constant default backfills without firing the existing row update triggers.
-- Replace it before commit so future inserts can never default to Space 1.
alter table public.lists add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.trips add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.budgets add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.items add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.options add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.photos add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.comments add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.reactions add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.trip_entries add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.trip_todos add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.trip_packing_items add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.trip_packing_checks add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);
alter table public.trip_expenses add column space_id uuid not null
  default '00000000-0000-0000-0000-000000000001' references public.spaces(id);

create function public.current_space_id() returns uuid
language sql stable set search_path = '' as $$
  select (array_agg(space_id))[1] from (
    select space_id from public.space_members where user_id = (select auth.uid()) limit 2
  ) as memberships
  having count(*) = 1;
$$;
revoke all on function public.current_space_id() from public, anon;
grant execute on function public.current_space_id() to authenticated;

alter table public.lists alter column space_id set default public.current_space_id();
alter table public.trips alter column space_id set default public.current_space_id();
alter table public.budgets alter column space_id drop default;
alter table public.items alter column space_id drop default;
alter table public.options alter column space_id drop default;
alter table public.photos alter column space_id drop default;
alter table public.comments alter column space_id drop default;
alter table public.reactions alter column space_id drop default;
alter table public.trip_entries alter column space_id drop default;
alter table public.trip_todos alter column space_id drop default;
alter table public.trip_packing_items alter column space_id drop default;
alter table public.trip_packing_checks alter column space_id drop default;
alter table public.trip_expenses alter column space_id drop default;

create function public.preserve_space_id() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.space_id is distinct from old.space_id then
    raise exception 'space_id is immutable' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.preserve_space_id() from public, anon, authenticated;

create function public.inherit_space_id() returns trigger
language plpgsql set search_path = '' as $$
declare
  parent_id uuid := (to_jsonb(new) ->> tg_argv[1])::uuid;
  parent_space_id uuid;
begin
  if tg_op = 'UPDATE' then
    if new.space_id is distinct from old.space_id then
      raise exception 'space_id is immutable' using errcode = '23514';
    end if;
  end if;

  execute format('select space_id from public.%I where id = $1', tg_argv[0])
    into parent_space_id using parent_id;
  if parent_space_id is null then
    raise exception 'Parent row is unavailable' using errcode = '23503';
  end if;
  if new.space_id is not null and new.space_id <> parent_space_id then
    raise exception 'space_id must match the parent row' using errcode = '23514';
  end if;

  new.space_id := parent_space_id;
  return new;
end;
$$;
revoke all on function public.inherit_space_id() from public, anon, authenticated;

create trigger enforce_space_id before update on public.lists
  for each row execute function public.preserve_space_id();

create trigger enforce_space_id before update on public.trips
  for each row execute function public.preserve_space_id();

create trigger enforce_space_id before insert or update on public.budgets
  for each row execute function public.inherit_space_id('lists', 'list_id');

create trigger enforce_space_id before insert or update on public.items
  for each row execute function public.inherit_space_id('lists', 'list_id');

create trigger enforce_space_id before insert or update on public.options
  for each row execute function public.inherit_space_id('items', 'item_id');

create trigger enforce_space_id before insert or update on public.photos
  for each row execute function public.inherit_space_id('items', 'item_id');

create trigger enforce_space_id before insert or update on public.comments
  for each row execute function public.inherit_space_id('items', 'item_id');

create trigger enforce_space_id before insert or update on public.reactions
  for each row execute function public.inherit_space_id('items', 'item_id');

create trigger enforce_space_id before insert or update on public.trip_entries
  for each row execute function public.inherit_space_id('trips', 'trip_id');

create trigger enforce_space_id before insert or update on public.trip_todos
  for each row execute function public.inherit_space_id('trips', 'trip_id');

create trigger enforce_space_id before insert or update on public.trip_packing_items
  for each row execute function public.inherit_space_id('trips', 'trip_id');

create trigger enforce_space_id before insert or update on public.trip_packing_checks
  for each row execute function public.inherit_space_id('trip_packing_items', 'item_id');

create trigger enforce_space_id before insert or update on public.trip_expenses
  for each row execute function public.inherit_space_id('trips', 'trip_id');

-- Keep the original ownership and authorship values and their delete actions.
alter table public.profiles
  drop constraint profiles_user_id_fkey,
  add constraint profiles_user_id_fkey foreign key (user_id) references auth.users(id);
alter table public.lists
  drop constraint lists_created_by_fkey,
  add constraint lists_created_by_fkey foreign key (created_by) references auth.users(id);
alter table public.budgets
  drop constraint budgets_user_id_fkey,
  add constraint budgets_user_id_fkey foreign key (user_id) references auth.users(id);
alter table public.items
  drop constraint items_owner_id_fkey,
  add constraint items_owner_id_fkey foreign key (owner_id) references auth.users(id);
alter table public.photos
  drop constraint photos_owner_id_fkey,
  add constraint photos_owner_id_fkey foreign key (owner_id) references auth.users(id);
alter table public.comments
  drop constraint comments_author_id_fkey,
  add constraint comments_author_id_fkey foreign key (author_id) references auth.users(id);
alter table public.reactions
  drop constraint reactions_user_id_fkey,
  add constraint reactions_user_id_fkey foreign key (user_id) references auth.users(id);
alter table public.trips
  drop constraint trips_created_by_fkey,
  add constraint trips_created_by_fkey foreign key (created_by) references auth.users(id);
alter table public.trip_entries
  drop constraint trip_entries_created_by_fkey,
  add constraint trip_entries_created_by_fkey foreign key (created_by) references auth.users(id);
alter table public.trip_todos
  drop constraint trip_todos_assignee_id_fkey,
  add constraint trip_todos_assignee_id_fkey foreign key (assignee_id) references auth.users(id) on delete set null;
alter table public.trip_todos
  drop constraint trip_todos_created_by_fkey,
  add constraint trip_todos_created_by_fkey foreign key (created_by) references auth.users(id);
alter table public.trip_packing_items
  drop constraint trip_packing_items_created_by_fkey,
  add constraint trip_packing_items_created_by_fkey foreign key (created_by) references auth.users(id);
alter table public.trip_packing_checks
  drop constraint trip_packing_checks_member_id_fkey,
  add constraint trip_packing_checks_member_id_fkey foreign key (member_id) references auth.users(id);
alter table public.trip_expenses
  drop constraint trip_expenses_created_by_fkey,
  add constraint trip_expenses_created_by_fkey foreign key (created_by) references auth.users(id);

-- A to-do can still be unassigned. Only new or changed assignments require a
-- current co-member; existing assignments survive later membership changes.
create function public.validate_todo_assignee() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.assignee_id is not distinct from old.assignee_id then
      return new;
    end if;
  end if;

  if new.assignee_id is not null and not exists (
    select 1 from public.space_members
    where space_id = new.space_id and user_id = new.assignee_id
  ) then
    raise exception 'To-do assignee must belong to the space' using errcode = '23503';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_todo_assignee() from public, anon, authenticated;

create trigger validate_todo_assignee before insert or update of assignee_id on public.trip_todos
  for each row execute function public.validate_todo_assignee();

alter policy member_read on public.members using (
  public.is_space_member('00000000-0000-0000-0000-000000000001')
  and exists (
    select 1 from public.space_members as membership
    where membership.space_id = '00000000-0000-0000-0000-000000000001'
      and membership.user_id = members.user_id
  )
);
revoke all on function public.is_member() from public, anon, authenticated;

alter policy member_read on public.profiles using (
  user_id = (select auth.uid()) or exists (
    select 1 from public.space_members as membership
    where membership.user_id = profiles.user_id
      and public.is_space_member(membership.space_id)
  )
);
alter policy member_insert on public.profiles with check (user_id = (select auth.uid()));
alter policy member_update on public.profiles
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter policy member_read on public.lists
  using (public.is_space_member(space_id));
alter policy member_read on public.budgets
  using (public.is_space_member(space_id));
alter policy member_read on public.items
  using (public.is_space_member(space_id));
alter policy member_read on public.options
  using (public.is_space_member(space_id));
alter policy member_read on public.photos
  using (public.is_space_member(space_id));
alter policy member_read on public.comments
  using (public.is_space_member(space_id));
alter policy member_read on public.reactions
  using (public.is_space_member(space_id));
alter policy member_insert on public.lists
  with check (public.is_space_member(space_id) and (created_by = (select auth.uid())));
alter policy member_update on public.lists
  using (public.is_space_member(space_id))
  with check (public.is_space_member(space_id));
alter policy member_delete on public.lists
  using (public.is_space_member(space_id) and (created_by = (select auth.uid())));
alter policy member_insert on public.budgets
  with check (public.is_space_member(space_id) and (user_id = (select auth.uid())));
alter policy member_update on public.budgets
  using (public.is_space_member(space_id) and (user_id = (select auth.uid())))
  with check (public.is_space_member(space_id) and (user_id = (select auth.uid())));
alter policy member_delete on public.budgets
  using (public.is_space_member(space_id) and (user_id = (select auth.uid())));
alter policy member_insert on public.items
  with check (public.is_space_member(space_id) and (owner_id = (select auth.uid())));
alter policy member_update on public.items
  using (public.is_space_member(space_id) and (owner_id = (select auth.uid())))
  with check (public.is_space_member(space_id) and (owner_id = (select auth.uid())));
alter policy member_delete on public.items
  using (public.is_space_member(space_id) and (owner_id = (select auth.uid())));
alter policy member_insert on public.options
  with check (public.is_space_member(space_id) and (exists(select 1 from public.items i where i.id = options.item_id and i.owner_id = (select auth.uid()))));
alter policy member_update on public.options
  using (public.is_space_member(space_id) and (exists(select 1 from public.items i where i.id = options.item_id and i.owner_id = (select auth.uid()))))
  with check (public.is_space_member(space_id) and (exists(select 1 from public.items i where i.id = options.item_id and i.owner_id = (select auth.uid()))));
alter policy member_delete on public.options
  using (public.is_space_member(space_id) and (exists(select 1 from public.items i where i.id = options.item_id and i.owner_id = (select auth.uid()))));
alter policy member_insert on public.photos
  with check (public.is_space_member(space_id) and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = photos.item_id and i.owner_id = (select auth.uid()))));
alter policy member_update on public.photos
  using (public.is_space_member(space_id) and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = photos.item_id and i.owner_id = (select auth.uid()))))
  with check (public.is_space_member(space_id) and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = photos.item_id and i.owner_id = (select auth.uid()))));
alter policy member_delete on public.photos
  using (public.is_space_member(space_id) and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = photos.item_id and i.owner_id = (select auth.uid()))));
alter policy member_insert on public.comments
  with check (public.is_space_member(space_id) and (author_id = (select auth.uid())));
alter policy member_update on public.comments
  using (public.is_space_member(space_id) and (author_id = (select auth.uid())))
  with check (public.is_space_member(space_id) and (author_id = (select auth.uid())));
alter policy member_delete on public.comments
  using (public.is_space_member(space_id) and (author_id = (select auth.uid())));
alter policy member_insert on public.reactions
  with check (public.is_space_member(space_id) and (user_id = (select auth.uid())));
alter policy member_delete on public.reactions
  using (public.is_space_member(space_id) and (user_id = (select auth.uid())));
alter policy member_read on public.trips
  using (public.is_space_member(space_id));
alter policy member_insert on public.trips
  with check (public.is_space_member(space_id) and created_by = (select auth.uid()));
alter policy member_update on public.trips
  using (public.is_space_member(space_id))
  with check (public.is_space_member(space_id));
alter policy member_delete on public.trips
  using (public.is_space_member(space_id));
alter policy member_read on public.trip_entries
  using (public.is_space_member(space_id));
alter policy member_insert on public.trip_entries
  with check (public.is_space_member(space_id) and created_by = (select auth.uid()));
alter policy member_update on public.trip_entries
  using (public.is_space_member(space_id))
  with check (public.is_space_member(space_id));
alter policy member_delete on public.trip_entries
  using (public.is_space_member(space_id));

alter policy member_read on public.trip_todos using (public.is_space_member(space_id));
alter policy member_update on public.trip_todos
  using (public.is_space_member(space_id)) with check (public.is_space_member(space_id));
alter policy member_delete on public.trip_todos using (public.is_space_member(space_id));
alter policy member_insert on public.trip_todos
  with check (public.is_space_member(space_id) and created_by = (select auth.uid()));

alter policy member_read on public.trip_packing_items using (public.is_space_member(space_id));
alter policy member_update on public.trip_packing_items
  using (public.is_space_member(space_id)) with check (public.is_space_member(space_id));
alter policy member_delete on public.trip_packing_items using (public.is_space_member(space_id));

alter policy member_read on public.trip_packing_checks using (public.is_space_member(space_id));
alter policy member_update on public.trip_packing_checks
  using (bringing and public.is_space_member(space_id)) with check (bringing and public.is_space_member(space_id));

alter policy member_read on public.trip_expenses using (public.is_space_member(space_id));
alter policy member_update on public.trip_expenses
  using (public.is_space_member(space_id)) with check (public.is_space_member(space_id));
alter policy member_delete on public.trip_expenses using (public.is_space_member(space_id));
alter policy member_insert on public.trip_expenses
  with check (public.is_space_member(space_id) and created_by = (select auth.uid()));

create or replace function public.create_trip_packing_item(p_trip_id uuid, p_name text, p_bringers uuid[])
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target_space_id uuid;
  item public.trip_packing_items;
  boxes jsonb;
begin
  select space_id into target_space_id from public.trips where id = p_trip_id;
  if not public.is_space_member(target_space_id) then
    raise exception 'Trip membership is required' using errcode = '42501';
  end if;
  if p_bringers is null or cardinality(p_bringers) not between 1 and 2 then
    raise exception 'Choose one or two bringers' using errcode = '23514';
  end if;

  if exists (
    select 1 from unnest(p_bringers) as b(user_id)
    where not exists (
      select 1 from public.space_members as membership
      where membership.space_id = target_space_id and membership.user_id = b.user_id
    )
  ) then
    raise exception 'Bringers must belong to the space' using errcode = '23503';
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

create or replace function public.edit_trip_packing_item(p_item_id uuid, p_name text default null, p_bringers uuid[] default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  item public.trip_packing_items;
  boxes jsonb;
begin
  -- Serialize edits to the same item, including edits that only change bringers.
  select * into item from public.trip_packing_items
    where id = p_item_id and public.is_space_member(space_id) for update;
  if not found then
    -- Use the same denial for missing and foreign-space IDs.
    raise exception 'This packing item was already deleted.' using errcode = 'P0002';
  end if;

  if p_bringers is not null then
    if cardinality(p_bringers) not between 1 and 2 or
      (select count(distinct m.user_id) from unnest(p_bringers) as b(user_id)
        join public.space_members m on m.user_id = b.user_id and m.space_id = item.space_id) <> cardinality(p_bringers) then
      raise exception 'Choose one or two distinct trip members as bringers' using errcode = '23514';
    end if;

    update public.trip_packing_checks set bringing = false
      where item_id = item.id and bringing and member_id <> all(p_bringers);
    insert into public.trip_packing_checks as box(item_id, member_id)
      select item.id, bringer from unnest(p_bringers) as bringer
      on conflict (item_id, member_id) do update set bringing = true where not box.bringing;
  end if;

  if p_name is not null then
    update public.trip_packing_items set name = p_name where id = item.id returning * into item;
  end if;

  select jsonb_agg(jsonb_build_object('member_id', member_id, 'checked', checked, 'bringing', bringing))
    into boxes from public.trip_packing_checks where item_id = item.id;
  return to_jsonb(item) || jsonb_build_object('checks', boxes);
end;
$$;

create index photos_full_path_idx on public.photos(path_full);
create index photos_thumb_path_idx on public.photos(path_thumb);

-- Upload precedes the photos insert. At upload time there is no photo row to
-- resolve a space from, so require an own path and at least one membership.
create or replace function public.can_write_photo(object_name text) returns boolean
language sql stable set search_path = '' as $$
  select split_part(object_name, '/', 1) = (select auth.uid())::text
    and exists (select 1 from public.space_members where user_id = (select auth.uid()));
$$;
revoke all on function public.can_write_photo(text) from public, anon, authenticated;
grant execute on function public.can_write_photo(text) to authenticated;

drop policy photos_member_read on storage.objects;
create policy photos_space_read on storage.objects for select to authenticated using (
  bucket_id = 'photos' and (
    split_part(name, '/', 1) = (select auth.uid())::text or exists (
      select 1 from public.photos as photo
      where (photo.path_full = objects.name or photo.path_thumb = objects.name)
        and public.is_space_member(photo.space_id)
    )
  )
);
alter policy photos_owner_insert on storage.objects
  with check (bucket_id = 'photos' and public.can_write_photo(name));
alter policy photos_owner_delete on storage.objects
  using (bucket_id = 'photos' and split_part(name, '/', 1) = (select auth.uid())::text);

commit;
