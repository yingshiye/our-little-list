begin;

alter table public.trip_packing_checks
  add column bringing boolean not null default true;

-- A stale client must not change a preserved tick.
alter policy member_update on public.trip_packing_checks
  using (bringing and (select public.is_member()))
  with check (bringing and (select public.is_member()));

create function public.edit_trip_packing_item(p_item_id uuid, p_name text default null, p_bringers uuid[] default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  item public.trip_packing_items;
  boxes jsonb;
begin
  if not public.is_member() then
    raise exception 'Trip membership is required' using errcode = '42501';
  end if;

  -- Serialize edits to the same item, including edits that only change bringers.
  select * into item from public.trip_packing_items where id = p_item_id for update;
  if not found then
    raise exception 'This packing item was already deleted.' using errcode = 'P0002';
  end if;

  if p_bringers is not null then
    if cardinality(p_bringers) not between 1 and 2 or
      (select count(distinct m.user_id) from unnest(p_bringers) as b(user_id)
        join public.members m using (user_id)) <> cardinality(p_bringers) then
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
revoke all on function public.edit_trip_packing_item(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.edit_trip_packing_item(uuid, text, uuid[]) to authenticated;

commit;
