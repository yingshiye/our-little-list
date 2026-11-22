begin;
alter table public.budgets
  add column forwarding_amount numeric check (forwarding_amount >= 0),
  add column forwarding_currency text check (forwarding_currency in ('USD', 'CNY')),
  add column forwarding_paid boolean not null default false,
  add constraint forwarding_amount_requires_currency
    check (forwarding_amount is null or forwarding_currency is not null);
commit;
