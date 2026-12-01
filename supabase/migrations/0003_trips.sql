begin;

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name ~ '[^[:space:]]'),
  start_date date not null,
  end_date date not null,
  budget_usd numeric check (budget_usd >= 0 and budget_usd < 'Infinity'::numeric),
  created_by uuid not null references public.members(user_id),
  created_at timestamptz not null default now(),
  constraint trip_date_range check (
    isfinite(start_date) and isfinite(end_date)
    and end_date - start_date between 0 and 59
  )
);

create table public.trip_entries (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null check (title ~ '[^[:space:]]'),
  day_number integer check (day_number >= 1),
  time time without time zone,
  address text,
  notes text,
  link text check (link ~* '^https?://[^[:space:]/?#]+[^[:space:]]*$'),
  cost_usd numeric check (cost_usd >= 0 and cost_usd < 'Infinity'::numeric),
  is_stay boolean not null default false,
  end_day_number integer,
  created_by uuid not null references public.members(user_id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trip_entry_checkout check (
    end_day_number is null or (is_stay and end_day_number >= 1 and end_day_number >= coalesce(day_number, 1))
  )
);

create index trip_entries_trip_idx on public.trip_entries(trip_id, id);

create function public.validate_trip_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.created_by is distinct from old.created_by then
      raise exception 'created_by is immutable' using errcode = '23514';
    end if;
  end if;
  if tg_table_name = 'trip_entries' then
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;
revoke all on function public.validate_trip_write() from public, anon, authenticated;
create trigger preserve_trip_creator before update on public.trips
  for each row execute function public.validate_trip_write();
create trigger maintain_trip_entry before insert or update on public.trip_entries
  for each row execute function public.validate_trip_write();

alter table public.trips enable row level security;
alter table public.trip_entries enable row level security;
revoke all on public.trips, public.trip_entries from public, anon, authenticated;
grant select, insert, update, delete on public.trips, public.trip_entries to authenticated;

create policy member_read on public.trips for select to authenticated using ((select public.is_member()));
create policy member_insert on public.trips for insert to authenticated
  with check ((select public.is_member()) and created_by = (select auth.uid()));
create policy member_update on public.trips for update to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));
create policy member_delete on public.trips for delete to authenticated using ((select public.is_member()));

create policy member_read on public.trip_entries for select to authenticated using ((select public.is_member()));
create policy member_insert on public.trip_entries for insert to authenticated
  with check ((select public.is_member()) and created_by = (select auth.uid()));
create policy member_update on public.trip_entries for update to authenticated
  using ((select public.is_member())) with check ((select public.is_member()));
create policy member_delete on public.trip_entries for delete to authenticated using ((select public.is_member()));

commit;
