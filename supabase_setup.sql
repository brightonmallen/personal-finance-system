-- Northstar application access layer
-- Run this after the personal-finance domain tables have been created in Supabase.
-- Authentication profiles are separate from the finance domain tables.

begin;

create table if not exists public.app_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'summary_viewer')),
  display_name text not null,
  created_at timestamptz not null default now()
);

alter table public.app_profiles enable row level security;
drop policy if exists "Users can read their own app profile" on public.app_profiles;
create policy "Users can read their own app profile"
  on public.app_profiles for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.app_profiles from public, anon, authenticated;
grant select on public.app_profiles to authenticated;

-- Demo accounts use fixed email addresses so their role cannot be chosen by a
-- signup form or changed by the signed-in user. Create those Auth users with
-- the grader-note passwords, then this trigger assigns their application role.
create or replace function public.assign_northstar_demo_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_email text := lower(coalesce(new.email, ''));
  assigned_role text;
  assigned_name text;
begin
  if normalized_email = 'owner.demo@northstar.test' then
    assigned_role := 'owner';
    assigned_name := 'Brighton Allen';
  elsif normalized_email = 'viewer.demo@northstar.test' then
    assigned_role := 'summary_viewer';
    assigned_name := 'Summary Viewer';
  else
    return new;
  end if;

  insert into public.app_profiles (user_id, role, display_name)
  values (new.id, assigned_role, assigned_name)
  on conflict (user_id) do update
    set role = excluded.role, display_name = excluded.display_name;
  return new;
end;
$$;

drop trigger if exists northstar_assign_demo_role on auth.users;
create trigger northstar_assign_demo_role
  after insert or update of email on auth.users
  for each row execute function public.assign_northstar_demo_role();

-- Keep direct finance-table access owner-only. The summary viewer gets only the
-- aggregate RPC below; it cannot query transaction or account rows directly.
create or replace function public.northstar_is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_profiles p
    where p.user_id = (select auth.uid()) and p.role = 'owner'
  );
$$;

revoke all on function public.northstar_is_owner() from public, anon;
grant execute on function public.northstar_is_owner() to authenticated;

do $$
declare
  table_name text;
  finance_tables text[] := array[
    'financial_institution', 'account_type', 'merchant', 'account', 'budget',
    'savings_goal', 'recurring_rule', 'financial_transaction', 'account_transfer',
    'bill', 'transaction_split', 'goal_contribution'
  ];
begin
  foreach table_name in array finance_tables loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon', table_name);
    execute format('revoke delete, truncate, references, trigger on public.%I from authenticated', table_name);
    execute format('drop policy if exists "Northstar owner read" on public.%I', table_name);
    execute format('drop policy if exists "Northstar owner insert" on public.%I', table_name);
    execute format('drop policy if exists "Northstar owner update" on public.%I', table_name);
    execute format('create policy "Northstar owner read" on public.%I for select to authenticated using (public.northstar_is_owner())', table_name);
    execute format('create policy "Northstar owner insert" on public.%I for insert to authenticated with check (public.northstar_is_owner())', table_name);
    execute format('create policy "Northstar owner update" on public.%I for update to authenticated using (public.northstar_is_owner()) with check (public.northstar_is_owner())', table_name);
    execute format('grant select, insert, update on public.%I to authenticated', table_name);
  end loop;
end;
$$;

grant usage on all sequences in schema public to authenticated;

-- The original schema includes this convenience view. Views can run with their
-- owner's privileges, so do not expose it to either app role directly.
revoke all on public.vw_budget_spending_summary from public, anon, authenticated;

-- Summary Viewer output contains only counts and percentages; no amounts,
-- account names, merchant names, dates, or transaction descriptions are returned.
create or replace function public.summary_viewer_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  budget_total integer;
  budget_within integer;
  goal_average integer;
  upcoming_count integer;
  progress_items jsonb;
begin
  if not exists (
    select 1 from public.app_profiles p
    where p.user_id = (select auth.uid()) and p.role in ('owner', 'summary_viewer')
  ) then
    raise exception 'Not authorized';
  end if;

  select count(*), count(*) filter (where coalesce(actual.total, 0) <= b.planned_amount)
    into budget_total, budget_within
  from public.budget b
  left join lateral (
    select sum(s.allocated_amount) as total
    from public.transaction_split s
    join public.financial_transaction t on t.transaction_id = s.transaction_id
    where s.budget_id = b.budget_id
      and t.status = 'posted'
      and t.transaction_type = 'expense'
      and t.transaction_date between greatest(b.start_date, date_trunc('month', current_date)::date)
        and least(b.end_date, (date_trunc('month', current_date) + interval '1 month - 1 day')::date)
  ) actual on true
  where b.start_date <= current_date and b.end_date >= current_date;

  select coalesce(round(avg(least(100, coalesce(total.saved, 0) * 100.0 / nullif(g.target_amount, 0))))::integer, 0)
    into goal_average
  from public.savings_goal g
  left join lateral (
    select sum(gc.amount) as saved
    from public.goal_contribution gc
    where gc.goal_id = g.goal_id
  ) total on true
  where g.status = 'active';

  select count(*) into upcoming_count
  from public.bill b
  where b.status in ('upcoming', 'due', 'overdue')
    and b.due_date between current_date and current_date + 30;

  select coalesce(jsonb_agg(item), '[]'::jsonb) into progress_items
  from (
    select jsonb_build_object(
      'label', 'Categories within plan',
      'value', case when budget_total = 0 then 'No current budgets'
        else budget_within::text || ' of ' || budget_total::text end
    ) as item
    union all
    select jsonb_build_object('label', 'Average savings goal progress', 'value', goal_average::text || '%')
    union all
    select jsonb_build_object('label', 'Bills due in the next 30 days', 'value', upcoming_count::text)
  ) summary_rows;

  return jsonb_build_object(
    'budget_health', case when budget_total = 0 then '—' else budget_within::text || ' / ' || budget_total::text end,
    'savings_momentum', goal_average::text || '%',
    'upcoming_obligations', upcoming_count::text,
    'progress', progress_items
  );
end;
$$;

revoke all on function public.summary_viewer_dashboard() from public, anon;
grant execute on function public.summary_viewer_dashboard() to authenticated;

-- Assign rows to existing demo users if Auth accounts already exist.
insert into public.app_profiles (user_id, role, display_name)
select id,
       case lower(email)
         when 'owner.demo@northstar.test' then 'owner'
         else 'summary_viewer'
       end,
       case lower(email)
         when 'owner.demo@northstar.test' then 'Brighton Allen'
         else 'Summary Viewer'
       end
from auth.users
where lower(email) in ('owner.demo@northstar.test', 'viewer.demo@northstar.test')
on conflict (user_id) do update
  set role = excluded.role, display_name = excluded.display_name;

commit;
