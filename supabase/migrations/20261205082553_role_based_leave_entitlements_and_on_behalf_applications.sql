insert into public.permissions (code, description)
values (
  'leave.apply_for_others',
  'Submit leave applications on behalf of other company members'
)
on conflict (code) do update
set description = excluded.description;

alter table public.leave_balances
  add column if not exists is_individual_override boolean not null default false;

update public.leave_balances balance
set is_individual_override = true
from public.company_leave_types leave_type
where leave_type.id = balance.leave_type_id
  and balance.days_allocated <> leave_type.days_per_year;

create table if not exists public.leave_role_entitlements (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  role_id uuid not null references public.company_roles (id) on delete cascade,
  leave_type_id uuid not null references public.company_leave_types (id) on delete cascade,
  year integer not null check (year between 2000 and 2100),
  days_allocated integer not null check (days_allocated between 0 and 365),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, role_id, leave_type_id, year)
);

create index if not exists leave_role_entitlements_company_year_idx
  on public.leave_role_entitlements (company_id, year);

alter table public.leave_role_entitlements enable row level security;
revoke all on public.leave_role_entitlements from anon, authenticated;
grant select on public.leave_role_entitlements to authenticated;
grant all on public.leave_role_entitlements to service_role;

create policy "Members can view their role leave entitlements"
  on public.leave_role_entitlements
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.company_memberships membership
      where membership.company_id = leave_role_entitlements.company_id
        and membership.role_id = leave_role_entitlements.role_id
        and membership.user_id = (select auth.uid())
        and membership.status = 'active'
    )
  );

drop policy if exists "Leave requests are visible to employees and managers"
  on public.leave_requests;
create policy "Leave requests are visible to employees and managers"
  on public.leave_requests
  for select
  to authenticated
  using (
    employee_id = (select auth.uid())
    or created_by = (select auth.uid())
    or public.current_user_has_company_permission(company_id, 'leave.view')
  );

create or replace function public.prevent_leave_submitter_approval()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
begin
  if actor_id is not null
    and old.created_by = actor_id
    and old.employee_id <> actor_id
    and (
      new.status is distinct from old.status
      or new.review_note is distinct from old.review_note
      or new.reviewed_by is distinct from old.reviewed_by
      or new.reviewed_at is distinct from old.reviewed_at
      or new.supervisor_status is distinct from old.supervisor_status
      or new.supervisor_note is distinct from old.supervisor_note
      or new.supervisor_id is distinct from old.supervisor_id
      or new.supervisor_reviewed_at is distinct from old.supervisor_reviewed_at
      or new.manager_status is distinct from old.manager_status
      or new.manager_note is distinct from old.manager_note
      or new.manager_id is distinct from old.manager_id
      or new.manager_reviewed_at is distinct from old.manager_reviewed_at
      or new.final_status is distinct from old.final_status
      or new.final_note is distinct from old.final_note
      or new.final_reviewer_id is distinct from old.final_reviewer_id
      or new.final_reviewed_at is distinct from old.final_reviewed_at
      or new.currently_visible_to_permission
        is distinct from old.currently_visible_to_permission
      or new.next_approver_id is distinct from old.next_approver_id
      or new.next_approver_stage is distinct from old.next_approver_stage
      or new.stage_entered_at is distinct from old.stage_entered_at
    ) then
    raise exception 'The user who submitted this leave application cannot approve or reject it'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_leave_submitter_approval()
  from public, anon, authenticated;

drop trigger if exists leave_requests_prevent_submitter_approval
  on public.leave_requests;
create trigger leave_requests_prevent_submitter_approval
  before update on public.leave_requests
  for each row
  execute function public.prevent_leave_submitter_approval();

create or replace function public.ensure_leave_balance(
  p_company_id uuid,
  p_user_id uuid,
  p_leave_type_id uuid,
  p_year integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  allocated_days integer;
begin
  if p_year is null or p_year < 2000 or p_year > 2100 then
    raise exception 'Choose a valid leave year' using errcode = '22023';
  end if;

  select coalesce(role_entitlement.days_allocated, leave_type.days_per_year)
  into allocated_days
  from public.company_leave_types leave_type
  join public.company_memberships membership
    on membership.company_id = leave_type.company_id
   and membership.user_id = p_user_id
   and membership.status = 'active'
  left join public.leave_role_entitlements role_entitlement
    on role_entitlement.company_id = membership.company_id
   and role_entitlement.role_id = membership.role_id
   and role_entitlement.leave_type_id = leave_type.id
   and role_entitlement.year = p_year
  where leave_type.id = p_leave_type_id
    and leave_type.company_id = p_company_id
    and leave_type.is_active;

  if allocated_days is null then
    raise exception 'Choose an active company member and leave type'
      using errcode = '22023';
  end if;

  insert into public.leave_balances as existing_balance (
    company_id, user_id, leave_type_id, year, days_allocated, days_used
  )
  values (
    p_company_id, p_user_id, p_leave_type_id, p_year, allocated_days, 0
  )
  on conflict (company_id, user_id, leave_type_id, year)
  do update
  set days_allocated = case
        when not existing_balance.is_individual_override
          then excluded.days_allocated
        else existing_balance.days_allocated
      end,
      updated_at = now();
end;
$$;

revoke all on function public.ensure_leave_balance(uuid, uuid, uuid, integer)
  from public, anon, authenticated;
grant execute on function public.ensure_leave_balance(uuid, uuid, uuid, integer)
  to service_role;

create or replace function public.set_company_role_leave_entitlement(
  requested_company_id uuid,
  requested_role_id uuid,
  requested_leave_type_id uuid,
  requested_year integer,
  requested_days_allocated integer,
  requested_updated_by uuid
)
returns public.leave_role_entitlements
language plpgsql
security definer
set search_path = ''
as $$
declare
  entitlement public.leave_role_entitlements%rowtype;
  max_days_used integer;
begin
  if requested_year is null
    or requested_days_allocated is null
    or requested_role_id is null
    or requested_leave_type_id is null
    or requested_updated_by is null
    or requested_year < 2000 or requested_year > 2100
    or requested_days_allocated < 0
    or requested_days_allocated > 365 then
    raise exception 'Choose a valid leave year and entitlement'
      using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.company_roles role
    where role.id = requested_role_id
      and role.company_id = requested_company_id
  ) or not exists (
    select 1
    from public.company_leave_types leave_type
    where leave_type.id = requested_leave_type_id
      and leave_type.company_id = requested_company_id
      and leave_type.is_active
  ) then
    raise exception 'Choose a role and active leave type from this company'
      using errcode = '22023';
  end if;

  select coalesce(max(balance.days_used), 0)
  into max_days_used
  from public.leave_balances balance
  join public.company_memberships membership
    on membership.company_id = balance.company_id
   and membership.user_id = balance.user_id
  where balance.company_id = requested_company_id
    and balance.leave_type_id = requested_leave_type_id
    and balance.year = requested_year
    and membership.role_id = requested_role_id
    and membership.status = 'active'
    and not balance.is_individual_override;

  if requested_days_allocated < max_days_used then
    raise exception 'Entitled days cannot be lower than days already used by this role'
      using errcode = '22023';
  end if;

  insert into public.leave_role_entitlements (
    company_id, role_id, leave_type_id, year, days_allocated,
    created_by, updated_by
  )
  values (
    requested_company_id, requested_role_id, requested_leave_type_id,
    requested_year, requested_days_allocated, requested_updated_by,
    requested_updated_by
  )
  on conflict (company_id, role_id, leave_type_id, year)
  do update
  set days_allocated = excluded.days_allocated,
      updated_by = excluded.updated_by,
      updated_at = now()
  returning * into entitlement;

  update public.leave_balances balance
  set days_allocated = requested_days_allocated,
      updated_at = now()
  from public.company_memberships membership
  where balance.company_id = requested_company_id
    and balance.leave_type_id = requested_leave_type_id
    and balance.year = requested_year
    and balance.user_id = membership.user_id
    and membership.company_id = requested_company_id
    and membership.role_id = requested_role_id
    and membership.status = 'active'
    and not balance.is_individual_override;

  return entitlement;
end;
$$;

revoke all on function public.set_company_role_leave_entitlement(
  uuid, uuid, uuid, integer, integer, uuid
) from public, anon, authenticated;
grant execute on function public.set_company_role_leave_entitlement(
  uuid, uuid, uuid, integer, integer, uuid
) to service_role;