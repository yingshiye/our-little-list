begin;
create table public.members (user_id uuid primary key references auth.users(id) on delete cascade, created_at timestamptz not null default now());
create function public.is_member() returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.members where user_id = (select auth.uid()));
$$;
revoke all on function public.is_member() from public;
grant execute on function public.is_member() to authenticated;
create table public.profiles (
 user_id uuid primary key references public.members(user_id), display_name text not null check(length(trim(display_name)) between 1 and 80),
 animal text not null check(animal in ('bunny','cat','dog','bear')), color text not null check(color ~ '^#[0-9A-Fa-f]{6}$'), created_at timestamptz not null default now());
create table public.lists (
 id uuid primary key default gen_random_uuid(), name text not null check(length(trim(name)) > 0),
 fx_cny_per_usd numeric not null check(fx_cny_per_usd > 0), default_tax_rate numeric not null default 0 check(default_tax_rate between 0 and 30),
 created_by uuid not null references public.members(user_id), created_at timestamptz not null default now());
create table public.budgets (
 list_id uuid references public.lists(id) on delete cascade, user_id uuid references public.members(user_id), amount_usd numeric not null check(amount_usd >= 0),
 created_at timestamptz not null default now(), primary key(list_id,user_id));
create table public.items (
 id uuid primary key default gen_random_uuid(), list_id uuid not null references public.lists(id) on delete cascade,
 owner_id uuid not null references public.members(user_id), name text not null check(length(trim(name)) > 0),
 priority text not null default 'want' check(priority in ('must','want','if_deal')), quantity integer not null default 1 check(quantity >= 1),
 coupon_code text, deadline date, notes text, status text not null default 'want' check(status in ('want','ordered','arrived','cancelled','returned')),
 chosen_option_id uuid, actual_amount numeric check(actual_amount >= 0), actual_currency text check(actual_currency in ('USD','CNY')), main_photo_id uuid,
 updated_at timestamptz not null default now(), created_at timestamptz not null default now());
create table public.options (
 id uuid primary key default gen_random_uuid(), item_id uuid not null references public.items(id) on delete cascade,
 variant text, store text, price numeric not null check(price >= 0), currency text not null check(currency in ('USD','CNY')),
 url text, channel text not null default 'online' check(channel in ('online','in_person')), address text, map_url text, hours_note text,
 tax_rate numeric check(tax_rate between 0 and 30), shipping_amount numeric check(shipping_amount >= 0), shipping_currency text check(shipping_currency in ('USD','CNY')),
 price_checked_at timestamptz not null default now(), created_at timestamptz not null default now());
create table public.photos (
 id uuid primary key default gen_random_uuid(), item_id uuid not null references public.items(id) on delete cascade,
 option_id uuid references public.options(id) on delete cascade, owner_id uuid not null references public.members(user_id),
 path_full text not null, path_thumb text not null, width integer not null check(width > 0), height integer not null check(height > 0), created_at timestamptz not null default now());
alter table public.items add foreign key(chosen_option_id) references public.options(id) on delete set null;
alter table public.items add foreign key(main_photo_id) references public.photos(id) on delete set null;
create table public.comments (
 id uuid primary key default gen_random_uuid(), item_id uuid not null references public.items(id) on delete cascade,
 author_id uuid not null references public.members(user_id), body text not null check(length(trim(body)) between 1 and 500), created_at timestamptz not null default now());
create table public.reactions (
 item_id uuid references public.items(id) on delete cascade, user_id uuid references public.members(user_id),
 emoji text check(emoji in ('heart','love','meh','no')), created_at timestamptz not null default now(), primary key(item_id,user_id,emoji));
create function public.validate_item() returns trigger language plpgsql set search_path = '' as $$
begin
 if TG_OP = 'UPDATE' then
  if new.owner_id <> old.owner_id then raise exception 'owner_id is immutable' using errcode = '23514'; end if;
  new.updated_at := clock_timestamp();
 end if;
 if new.chosen_option_id is not null and not exists(select 1 from public.options where id=new.chosen_option_id and item_id=new.id) then
  raise exception 'Chosen option must belong to item' using errcode = '23514'; end if;
 if new.main_photo_id is not null and not exists(select 1 from public.photos where id=new.main_photo_id and item_id=new.id) then
  raise exception 'Main photo must belong to item' using errcode = '23514'; end if;
 return new;
end; $$;
create trigger validate_item before insert or update on public.items for each row execute function public.validate_item();
create function public.validate_child() returns trigger language plpgsql set search_path = '' as $$
begin
 if TG_OP = 'UPDATE' and new.item_id <> old.item_id then raise exception 'item_id is immutable' using errcode = '23514'; end if;
 if TG_TABLE_NAME = 'photos' then
  if not exists(select 1 from public.items where id=new.item_id and owner_id=new.owner_id) then raise exception 'Photo owner must match item' using errcode = '23514'; end if;
  if new.option_id is not null and not exists(select 1 from public.options where id=new.option_id and item_id=new.item_id) then raise exception 'Photo option must belong to item' using errcode = '23514'; end if;
  if new.path_full !~ ('^' || new.owner_id::text || '/' || new.item_id::text || '/[0-9a-fA-F-]+-full[.]jpg$') or
     new.path_thumb <> replace(new.path_full, '-full.jpg', '-thumb.jpg') then raise exception 'Invalid photo paths' using errcode = '23514'; end if;
 end if;
 return new;
end; $$;
create trigger validate_option before insert or update on public.options for each row execute function public.validate_child();
create trigger validate_photo before insert or update on public.photos for each row execute function public.validate_child();
alter table public.members enable row level security;
create policy member_read on public.members for select to authenticated using (public.is_member());
alter table public.profiles enable row level security;
create policy member_read on public.profiles for select to authenticated using (public.is_member());
alter table public.lists enable row level security;
create policy member_read on public.lists for select to authenticated using (public.is_member());
alter table public.budgets enable row level security;
create policy member_read on public.budgets for select to authenticated using (public.is_member());
alter table public.items enable row level security;
create policy member_read on public.items for select to authenticated using (public.is_member());
alter table public.options enable row level security;
create policy member_read on public.options for select to authenticated using (public.is_member());
alter table public.photos enable row level security;
create policy member_read on public.photos for select to authenticated using (public.is_member());
alter table public.comments enable row level security;
create policy member_read on public.comments for select to authenticated using (public.is_member());
alter table public.reactions enable row level security;
create policy member_read on public.reactions for select to authenticated using (public.is_member());
revoke all on public.members, public.profiles, public.lists, public.budgets, public.items, public.options, public.photos, public.comments, public.reactions from anon, authenticated;
grant select on public.members to authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
create policy member_insert on public.profiles for insert to authenticated with check (public.is_member() and (user_id = (select auth.uid())));
create policy member_update on public.profiles for update to authenticated using (public.is_member() and (user_id = (select auth.uid()))) with check (public.is_member() and (user_id = (select auth.uid())));
grant select, insert, update, delete on public.lists to authenticated;
create policy member_insert on public.lists for insert to authenticated with check (public.is_member() and (created_by = (select auth.uid())));
create policy member_update on public.lists for update to authenticated using (public.is_member() and (true)) with check (public.is_member() and (true));
create policy member_delete on public.lists for delete to authenticated using (public.is_member() and (created_by = (select auth.uid()))) ;
grant select, insert, update, delete on public.budgets to authenticated;
create policy member_insert on public.budgets for insert to authenticated with check (public.is_member() and (user_id = (select auth.uid())));
create policy member_update on public.budgets for update to authenticated using (public.is_member() and (user_id = (select auth.uid()))) with check (public.is_member() and (user_id = (select auth.uid())));
create policy member_delete on public.budgets for delete to authenticated using (public.is_member() and (user_id = (select auth.uid()))) ;
grant select, insert, update, delete on public.items to authenticated;
create policy member_insert on public.items for insert to authenticated with check (public.is_member() and (owner_id = (select auth.uid())));
create policy member_update on public.items for update to authenticated using (public.is_member() and (owner_id = (select auth.uid()))) with check (public.is_member() and (owner_id = (select auth.uid())));
create policy member_delete on public.items for delete to authenticated using (public.is_member() and (owner_id = (select auth.uid()))) ;
grant select, insert, update, delete on public.options to authenticated;
create policy member_insert on public.options for insert to authenticated with check (public.is_member() and (exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid()))));
create policy member_update on public.options for update to authenticated using (public.is_member() and (exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid())))) with check (public.is_member() and (exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid()))));
create policy member_delete on public.options for delete to authenticated using (public.is_member() and (exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid())))) ;
grant select, insert, update, delete on public.photos to authenticated;
create policy member_insert on public.photos for insert to authenticated with check (public.is_member() and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid()))));
create policy member_update on public.photos for update to authenticated using (public.is_member() and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid())))) with check (public.is_member() and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid()))));
create policy member_delete on public.photos for delete to authenticated using (public.is_member() and (owner_id = (select auth.uid()) and exists(select 1 from public.items i where i.id = item_id and i.owner_id = (select auth.uid())))) ;
grant select, insert, update, delete on public.comments to authenticated;
create policy member_insert on public.comments for insert to authenticated with check (public.is_member() and (author_id = (select auth.uid())));
create policy member_update on public.comments for update to authenticated using (public.is_member() and (author_id = (select auth.uid()))) with check (public.is_member() and (author_id = (select auth.uid())));
create policy member_delete on public.comments for delete to authenticated using (public.is_member() and (author_id = (select auth.uid()))) ;
grant select, insert, update, delete on public.reactions to authenticated;
create policy member_insert on public.reactions for insert to authenticated with check (public.is_member() and (user_id = (select auth.uid())));
create policy member_delete on public.reactions for delete to authenticated using (public.is_member() and (user_id = (select auth.uid()))) ;

create function public.can_write_photo(object_name text) returns boolean language sql stable set search_path = '' as $$
 select public.is_member() and split_part(object_name, '/', 1) = (select auth.uid())::text;
$$;
revoke all on function public.can_write_photo(text) from public;
grant execute on function public.can_write_photo(text) to authenticated;
insert into storage.buckets(id,name,public) values ('photos','photos',false);
create policy photos_member_read on storage.objects for select to authenticated using (bucket_id='photos' and public.is_member());
create policy photos_owner_insert on storage.objects for insert to authenticated with check (bucket_id='photos' and public.can_write_photo(name));
create policy photos_owner_delete on storage.objects for delete to authenticated using (bucket_id='photos' and public.can_write_photo(name));
-- No UPDATE policy: overwriting/moving existing objects is intentionally disallowed.
create function public.preserve_list_creator() returns trigger language plpgsql set search_path = '' as $$
begin
 if new.created_by <> old.created_by then raise exception 'created_by is immutable' using errcode = '23514'; end if;
 return new;
end; $$;
create trigger preserve_list_creator before update on public.lists for each row execute function public.preserve_list_creator();
create index items_list_idx on public.items(list_id);
create index options_item_idx on public.options(item_id);
create index photos_item_idx on public.photos(item_id);
create index comments_item_idx on public.comments(item_id);
commit;
