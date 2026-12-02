insert into public.permissions (code, description)
values
  ('passport.storage.manage', 'Manage company passport storage locations'),
  ('passport.withdrawal.manage', 'Configure passport withdrawal workflow')
on conflict (code) do nothing;

insert into public.role_permissions (role_id, company_id, permission_code)
select role.id, role.company_id, permission.code
from public.company_roles role
cross join (
  values
    ('passport.storage.manage'),
    ('passport.withdrawal.manage')
) as permission(code)
where lower(trim(role.name)) in (
  'chairman', 'company owner / primary administrator'
)
on conflict (role_id, permission_code) do nothing;

create or replace function public.seed_passport_custody_permissions_for_role()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if lower(trim(new.name)) in (
    'chairman', 'company owner / primary administrator'
  ) then
    insert into public.role_permissions (role_id, company_id, permission_code)
    values
      (new.id, new.company_id, 'passport.storage.manage'),
      (new.id, new.company_id, 'passport.withdrawal.manage')
    on conflict (role_id, permission_code) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists company_roles_seed_passport_custody_permissions on public.company_roles;
create trigger company_roles_seed_passport_custody_permissions
  after insert or update of name on public.company_roles
  for each row execute function public.seed_passport_custody_permissions_for_role();
revoke all on function public.seed_passport_custody_permissions_for_role() from public, anon, authenticated;

create table if not exists public.company_passport_storage_locations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  branch_id uuid not null references public.company_branches (id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 120),
  is_active boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists company_passport_storage_locations_name_unique
  on public.company_passport_storage_locations (company_id, branch_id, lower(trim(name)));
create index if not exists company_passport_storage_locations_branch_idx
  on public.company_passport_storage_locations (company_id, branch_id, is_active);

create table if not exists public.company_passport_withdrawal_workflows (
  company_id uuid primary key references public.companies (id) on delete cascade,
  request_role_id uuid references public.company_roles (id) on delete set null,
  approval_role_id uuid references public.company_roles (id) on delete set null,
  initiation_role_id uuid references public.company_roles (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.candidate_passport_withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  passport_id uuid not null references public.candidate_passports (id) on delete restrict,
  candidate_id uuid not null references public.candidates (id) on delete restrict,
  requested_by uuid not null references auth.users (id) on delete restrict,
  reason text not null check (length(trim(reason)) between 1 and 2000),
  status text not null default 'pending_approval'
    check (status in ('pending_approval', 'pending_initiation', 'rejected', 'completed')),
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz,
  released_by uuid references auth.users (id) on delete set null,
  released_at timestamptz,
  decision_comment text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint candidate_passport_withdrawal_approver_differs_from_requester
    check (approved_by is null or approved_by <> requested_by),
  constraint candidate_passport_withdrawal_initiator_differs_from_requester
    check (released_by is null or released_by <> requested_by),
  constraint candidate_passport_withdrawal_initiator_differs_from_approver
    check (released_by is null or approved_by is null or released_by <> approved_by)
);

create unique index if not exists candidate_passport_withdrawal_one_open_request
  on public.candidate_passport_withdrawal_requests (passport_id)
  where status in ('pending_approval', 'pending_initiation');
create index if not exists candidate_passport_withdrawal_company_status_idx
  on public.candidate_passport_withdrawal_requests (company_id, status, created_at desc);

create table if not exists public.candidate_passport_withdrawal_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  request_id uuid not null references public.candidate_passport_withdrawal_requests (id) on delete cascade,
  action text not null check (action in ('request', 'approve', 'reject', 'initiate')),
  actor_id uuid not null references auth.users (id) on delete restrict,
  comment text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists candidate_passport_withdrawal_events_request_idx
  on public.candidate_passport_withdrawal_events (request_id, created_at);

alter table public.candidate_passports
  add column if not exists storage_location_id uuid
  references public.company_passport_storage_locations (id) on delete set null;

insert into public.company_passport_storage_locations (
  company_id, branch_id, name
)
select distinct passport.company_id, branch.id, trim(passport.storage_location)
from public.candidate_passports passport
join public.company_branches branch
  on branch.company_id = passport.company_id
  and lower(trim(branch.name)) = lower(trim(passport.storage_branch))
where passport.passport_status = 'available'
  and length(trim(passport.storage_location)) between 1 and 120
on conflict do nothing;

update public.candidate_passports passport
set storage_location_id = location.id
from public.company_branches branch
join public.company_passport_storage_locations location
  on location.branch_id = branch.id
where passport.company_id = location.company_id
  and lower(trim(branch.name)) = lower(trim(passport.storage_branch))
  and lower(trim(location.name)) = lower(trim(passport.storage_location))
  and passport.storage_location_id is null;

alter table public.candidates disable trigger candidates_enforce_workflow_permissions;
alter table public.candidates disable trigger candidates_sync_passport;
alter table public.candidates disable trigger candidates_enforce_passport_restoration;

update public.candidates candidate
set details = coalesce(candidate.details, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object(
  'passportStatus',
  case passport.passport_status
    when 'available' then 'Available'
    when 'with_agent' then 'With Agent'
    when 'withdrawn' then 'Withdrawn'
    when 'transferred' then 'Transferred'
    else 'Not Available'
  end,
  'passportBranch', nullif(passport.storage_branch, ''),
  'passportStorageLocation', nullif(passport.storage_location, ''),
  'passportStorageLocationId', passport.storage_location_id::text
))
from public.candidate_passports passport
where passport.candidate_id = candidate.id
  and passport.company_id = candidate.company_id;

update public.candidates candidate
set details = coalesce(candidate.details, '{}'::jsonb) || jsonb_build_object(
  'passportStatus', 'Not Available',
  'passportBranch', '',
  'passportStorageLocation', '',
  'passportStorageLocationId', ''
)
where not exists (
    select 1
    from public.candidate_passports passport
    where passport.candidate_id = candidate.id
      and passport.company_id = candidate.company_id
  )
  and lower(trim(coalesce(candidate.details ->> 'passportStatus', ''))) = 'available';

update public.candidates candidate
set details = coalesce(candidate.details, '{}'::jsonb) || jsonb_build_object(
  'passportStatus', 'Not Available'
)
where nullif(trim(coalesce(candidate.details ->> 'passportStatus', '')), '') is null;

alter table public.candidates enable trigger candidates_enforce_workflow_permissions;
alter table public.candidates enable trigger candidates_sync_passport;
alter table public.candidates enable trigger candidates_enforce_passport_restoration;

create or replace function public.seed_company_passport_withdrawal_workflow(requested_company_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.company_passport_withdrawal_workflows (
    company_id, request_role_id, approval_role_id, initiation_role_id
  )
  values (
    requested_company_id,
    (
      select role.id
      from public.company_roles role
      where role.company_id = requested_company_id
      order by case lower(trim(role.name))
        when 'document officer' then 1
        when 'supervisor' then 2
        when 'general manager' then 3
        when 'chairman' then 4
        else 5
      end, role.name
      limit 1
    ),
    (
      select role.id
      from public.company_roles role
      where role.company_id = requested_company_id
      order by case lower(trim(role.name))
        when 'chairman' then 1
        when 'company owner / primary administrator' then 2
        when 'general manager' then 3
        when 'supervisor' then 4
        else 5
      end, role.name
      limit 1
    ),
    (
      select role.id
      from public.company_roles role
      where role.company_id = requested_company_id
      order by case lower(trim(role.name))
        when 'document officer' then 1
        when 'general manager' then 2
        when 'supervisor' then 3
        when 'chairman' then 4
        when 'company owner / primary administrator' then 5
        else 6
      end, role.name
      limit 1
    )
  )
  on conflict (company_id) do nothing;
end;
$$;

revoke all on function public.seed_company_passport_withdrawal_workflow(uuid)
  from public, anon, authenticated;

select public.seed_company_passport_withdrawal_workflow(company.id)
from public.companies company;

create or replace function public.seed_passport_withdrawal_workflow_for_company()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.seed_company_passport_withdrawal_workflow(new.id);
  return new;
end;
$$;

drop trigger if exists zzz_companies_seed_passport_withdrawal_workflow on public.companies;
create trigger zzz_companies_seed_passport_withdrawal_workflow
  after insert on public.companies
  for each row execute function public.seed_passport_withdrawal_workflow_for_company();
revoke all on function public.seed_passport_withdrawal_workflow_for_company()
  from public, anon, authenticated;

alter table public.company_passport_storage_locations enable row level security;
alter table public.company_passport_withdrawal_workflows enable row level security;
alter table public.candidate_passport_withdrawal_requests enable row level security;
alter table public.candidate_passport_withdrawal_events enable row level security;

revoke all on public.company_passport_storage_locations from public, anon, authenticated;
revoke all on public.company_passport_withdrawal_workflows from public, anon, authenticated;
revoke all on public.candidate_passport_withdrawal_requests from public, anon, authenticated;
revoke all on public.candidate_passport_withdrawal_events from public, anon, authenticated;
grant select on public.company_passport_storage_locations to authenticated;
grant all on public.company_passport_storage_locations to service_role;
grant all on public.company_passport_withdrawal_workflows to service_role;
grant select on public.company_passport_withdrawal_workflows to authenticated;
grant select on public.candidate_passport_withdrawal_requests to authenticated;
grant all on public.candidate_passport_withdrawal_requests to service_role;
grant select on public.candidate_passport_withdrawal_events to authenticated;
grant all on public.candidate_passport_withdrawal_events to service_role;

drop policy if exists "Company members can view passport storage locations"
  on public.company_passport_storage_locations;
create policy "Company members can view passport storage locations"
  on public.company_passport_storage_locations for select to authenticated
  using (
    public.current_user_has_company_permission(company_id, 'passport.view')
    or public.current_user_has_company_permission(company_id, 'passport.edit')
    or public.current_user_has_company_permission(company_id, 'passport.storage.manage')
    or public.current_user_has_company_permission(company_id, 'candidates.register')
    or public.current_user_has_company_permission(company_id, 'candidates.edit')
  );

drop policy if exists "Authorized users can manage passport storage locations"
  on public.company_passport_storage_locations;
drop policy if exists "Authorized users can insert passport storage locations"
  on public.company_passport_storage_locations;
drop policy if exists "Authorized users can update passport storage locations"
  on public.company_passport_storage_locations;
drop policy if exists "Authorized users can delete passport storage locations"
  on public.company_passport_storage_locations;
create policy "Authorized users can insert passport storage locations"
  on public.company_passport_storage_locations for insert to authenticated
  with check (public.current_user_has_company_permission(company_id, 'passport.storage.manage'));
create policy "Authorized users can update passport storage locations"
  on public.company_passport_storage_locations for update to authenticated
  using (public.current_user_has_company_permission(company_id, 'passport.storage.manage'))
  with check (public.current_user_has_company_permission(company_id, 'passport.storage.manage'));
create policy "Authorized users can delete passport storage locations"
  on public.company_passport_storage_locations for delete to authenticated
  using (public.current_user_has_company_permission(company_id, 'passport.storage.manage'));

create policy "Passport viewers can view withdrawal workflows"
  on public.company_passport_withdrawal_workflows for select to authenticated
  using (public.current_user_has_company_permission(company_id, 'passport.view'));

create policy "Passport viewers can view withdrawal requests"
  on public.candidate_passport_withdrawal_requests for select to authenticated
  using (public.current_user_has_company_permission(company_id, 'passport.view'));

create policy "Passport viewers can view withdrawal events"
  on public.candidate_passport_withdrawal_events for select to authenticated
  using (public.current_user_has_company_permission(company_id, 'passport.view'));

create or replace function public.enforce_candidate_passport_storage_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  branch_name text;
  location_name text;
begin
  if new.passport_status <> 'available' then
    return new;
  end if;

  if tg_op = 'UPDATE'
    and old.storage_location_id is null
    and new.storage_location_id is null
    and old.storage_branch is not distinct from new.storage_branch
    and old.storage_location is not distinct from new.storage_location then
    return new;
  end if;

  if new.storage_location_id is null then
    raise exception 'Choose an active company storage location for an available passport.'
      using errcode = '23514';
  end if;

  select branch.name, location.name
    into branch_name, location_name
  from public.company_passport_storage_locations location
  join public.company_branches branch
    on branch.id = location.branch_id
    and branch.company_id = location.company_id
  where location.id = new.storage_location_id
    and location.company_id = new.company_id
    and location.is_active
    and lower(trim(branch.status)) = 'active';

  if not found then
    raise exception 'Choose an active storage location belonging to this company.'
      using errcode = '23514';
  end if;

  new.storage_branch := branch_name;
  new.storage_location := location_name;
  return new;
end;
$$;

drop trigger if exists candidate_passports_enforce_storage_location on public.candidate_passports;
create trigger candidate_passports_enforce_storage_location
  before insert or update of storage_location_id, storage_branch, storage_location, passport_status
  on public.candidate_passports
  for each row execute function public.enforce_candidate_passport_storage_location();
revoke all on function public.enforce_candidate_passport_storage_location()
  from public, anon, authenticated;

create or replace function public.sync_candidate_passport()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  passport_number_value text := trim(coalesce(new.details ->> 'passportNumber', ''));
  requested_status text := lower(trim(coalesce(new.details ->> 'passportStatus', '')));
  normalized_status text;
  branch_value text := trim(coalesce(new.details ->> 'passportBranch', ''));
  location_value text := trim(coalesce(new.details ->> 'passportStorageLocation', ''));
  location_id_value uuid;
  location_id_text text := trim(coalesce(new.details ->> 'passportStorageLocationId', ''));
  existing_location_id uuid;
  issue_value date;
  expiry_value date;
begin
  if passport_number_value = '' then
    return new;
  end if;

  if requested_status = 'available' then
    normalized_status := 'available';
  elsif requested_status in ('with agent', 'with_agent') then
    return new;
  else
    return new;
  end if;

  if location_id_text <> '' then
    if location_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Choose a valid company storage location.'
        using errcode = '23514';
    end if;
    location_id_value := location_id_text::uuid;

    select branch.name, location.name
      into branch_value, location_value
    from public.company_passport_storage_locations location
    join public.company_branches branch
      on branch.id = location.branch_id
      and branch.company_id = location.company_id
    where location.id = location_id_value
      and location.company_id = new.company_id
      and location.is_active
      and lower(trim(branch.status)) = 'active';

    if not found then
      raise exception 'Choose an active storage location belonging to this company.'
        using errcode = '23514';
    end if;
  else
    select passport.storage_location_id, passport.storage_branch, passport.storage_location
      into existing_location_id, branch_value, location_value
    from public.candidate_passports passport
    where passport.candidate_id = new.id
      and passport.company_id = new.company_id;

    if not found then
      raise exception 'Available passports require an active company storage location.'
        using errcode = '23514';
    end if;
    location_id_value := existing_location_id;
  end if;

  if location_id_value is null and (branch_value = '' or location_value = '') then
    raise exception 'Available passports require an active company storage location.'
      using errcode = '23514';
  end if;

  if coalesce(new.details ->> 'passportIssue', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    issue_value := (new.details ->> 'passportIssue')::date;
  end if;
  if coalesce(new.details ->> 'passportExpiry', '') ~ '^\d{4}-\d{2}-\d{2}$' then
    expiry_value := (new.details ->> 'passportExpiry')::date;
  end if;

  insert into public.candidate_passports (
    company_id, candidate_id, passport_number, issue_date, expiry_date,
    passport_status, storage_branch, storage_location, storage_location_id,
    status_updated_by
  ) values (
    new.company_id, new.id, passport_number_value, issue_value, expiry_value,
    normalized_status, branch_value, location_value, location_id_value,
    (select auth.uid())
  )
  on conflict (candidate_id, company_id) do update set
    passport_number = excluded.passport_number,
    issue_date = excluded.issue_date,
    expiry_date = excluded.expiry_date,
    storage_branch = case
      when excluded.storage_location_id is not null then excluded.storage_branch
      else candidate_passports.storage_branch
    end,
    storage_location = case
      when excluded.storage_location_id is not null then excluded.storage_location
      else candidate_passports.storage_location
    end,
    storage_location_id = coalesce(excluded.storage_location_id, candidate_passports.storage_location_id);
  return new;
end;
$$;

create or replace function public.candidate_is_operationally_locked(requested_candidate_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select
      lower(trim(coalesce(candidate.details ->> 'stage', ''))) in ('withdrawn', 'cancelled', 'canceled')
      or lower(trim(coalesce(candidate.details ->> 'passportStatus', ''))) in ('withdrawn', 'transferred')
      or lower(trim(coalesce(candidate.details ->> 'visaStatus', ''))) in ('cancelled', 'canceled')
      or lower(trim(coalesce(candidate.details ->> 'travelStatus', ''))) in ('cancelled', 'canceled')
    from public.candidates candidate
    where candidate.id = requested_candidate_id
  ), true);
$$;

revoke all on function public.candidate_is_operationally_locked(uuid)
  from public, anon, authenticated;

create or replace function public.block_locked_candidate_record_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_candidate_id uuid;
  is_locked boolean;
begin
  requested_candidate_id := case when tg_op = 'DELETE' then old.candidate_id else new.candidate_id end;
  if requested_candidate_id is null then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  is_locked := public.candidate_is_operationally_locked(requested_candidate_id);
  if not is_locked then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_table_name = 'candidate_documents' and tg_op = 'INSERT' then
    return new;
  end if;

  if tg_table_name = 'candidate_passports'
    and tg_op = 'UPDATE'
    and old.passport_status in ('withdrawn', 'transferred')
    and new.passport_status = 'available'
    and old.status_changed_at <= now() - interval '30 days' then
    return new;
  end if;

  raise exception 'Cancelled or withdrawn candidates are locked. Only document uploads are allowed.'
    using errcode = '42501';
end;
$$;

revoke all on function public.block_locked_candidate_record_changes()
  from public, anon, authenticated;

do $$
declare
  target_table_name text;
begin
  foreach target_table_name in array array[
    'candidate_documents',
    'candidate_passports',
    'candidate_project_submissions',
    'company_payable_invoices',
    'financial_receipts',
    'medical_appointments',
    'passport_custody',
    'sms_contact_group_members'
  ] loop
    if exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and information_schema.columns.table_name = target_table_name
        and column_name = 'candidate_id'
    ) then
      execute format(
        'drop trigger if exists block_locked_candidate_record_changes on public.%I',
        target_table_name
      );
      execute format(
        'create trigger block_locked_candidate_record_changes before insert or update or delete on public.%I for each row execute function public.block_locked_candidate_record_changes()',
        target_table_name
      );
    end if;
  end loop;
end;
$$;

create or replace function public.block_locked_candidate_updates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if lower(trim(coalesce(new.details ->> 'stage', ''))) in ('withdrawn', 'cancelled', 'canceled')
      or lower(trim(coalesce(new.details ->> 'passportStatus', ''))) in ('withdrawn', 'transferred')
      or lower(trim(coalesce(new.details ->> 'visaStatus', ''))) in ('cancelled', 'canceled')
      or lower(trim(coalesce(new.details ->> 'travelStatus', ''))) in ('cancelled', 'canceled') then
      raise exception 'A candidate cannot be created in a cancelled or withdrawn state.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if not public.candidate_is_operationally_locked(old.id) then
    return new;
  end if;

  if lower(trim(coalesce(old.details ->> 'passportStatus', ''))) in ('withdrawn', 'transferred')
    and lower(trim(coalesce(old.details ->> 'visaStatus', ''))) not in ('cancelled', 'canceled')
    and lower(trim(coalesce(new.details ->> 'passportStatus', ''))) = 'available'
    and lower(trim(coalesce(new.details ->> 'stage', ''))) = 'registration'
    and lower(trim(coalesce(new.details ->> 'visaStatus', ''))) = lower(trim(coalesce(old.details ->> 'visaStatus', '')))
    and nullif(current_setting('app.passport_restoration_prior_status_at', true), '')::timestamptz
      <= now() - interval '30 days' then
    return new;
  end if;

  raise exception 'Cancelled or withdrawn candidates are locked. Only document uploads are allowed.'
    using errcode = '42501';
end;
$$;

drop trigger if exists candidates_block_locked_updates on public.candidates;
create trigger candidates_block_locked_updates
  before insert or update on public.candidates
  for each row execute function public.block_locked_candidate_updates();
revoke all on function public.block_locked_candidate_updates()
  from public, anon, authenticated;

create or replace function public.enforce_passport_status_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  is_authorized boolean;
begin
  if new.passport_status is not distinct from old.passport_status then
    new.status_changed_at := old.status_changed_at;
    new.status_updated_by := old.status_updated_by;
    return new;
  end if;

  select exists (
    select 1
    from public.company_memberships membership
    join public.company_roles role
      on role.id = membership.role_id and role.company_id = membership.company_id
    left join public.companies company on company.id = membership.company_id
    where membership.company_id = new.company_id
      and membership.user_id = actor_id
      and membership.status = 'active'
      and (
        company.primary_admin_user_id = actor_id
        or lower(trim(role.name)) in (
          'chairman', 'company owner / primary administrator', 'general manager', 'supervisor'
        )
        or (
          new.passport_status = 'withdrawn'
          and exists (
            select 1
            from public.candidate_passport_withdrawal_requests request
            where request.company_id = new.company_id
              and request.passport_id = old.id
              and request.candidate_id = new.candidate_id
              and request.status = 'completed'
              and request.released_by = actor_id
              and request.approved_by is not null
              and request.requested_by <> actor_id
              and request.approved_by <> actor_id
          )
        )
      )
  ) into is_authorized;

  if actor_id is null or not is_authorized then
    raise exception 'Passport status changes must follow the configured custody workflow.'
      using errcode = '42501';
  end if;

  if old.passport_status in ('withdrawn', 'transferred') then
    if new.passport_status <> 'available' then
      raise exception 'A withdrawn or transferred passport can only be restored to Available.'
        using errcode = '23514';
    end if;
    if old.status_changed_at > now() - interval '30 days' then
      raise exception 'A withdrawn or transferred passport can be restored only after 30 days.'
        using errcode = '23514';
    end if;
    perform set_config(
      'app.passport_restoration_prior_status_at',
      old.status_changed_at::text,
      true
    );
  end if;

  new.status_updated_by := actor_id;
  new.status_changed_at := now();
  return new;
end;
$$;

drop trigger if exists candidate_passports_enforce_status_access on public.candidate_passports;
create trigger candidate_passports_enforce_status_access
  before update on public.candidate_passports
  for each row execute function public.enforce_passport_status_access();
revoke all on function public.enforce_passport_status_access()
  from public, anon, authenticated;

create or replace function public.enforce_candidate_workflow_permissions()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  workflow_fields constant text[] := array[
    'stage', 'assignedProjectId', 'assignedContracts', 'contracts',
    'offerLetter', 'wakalaReceived', 'molReceived', 'enjaz',
    'visaStatus', 'visaProjectId', 'visaProjectName', 'visaReceivedAt',
    'travelStatus', 'ticketNumber', 'bookingReference', 'travelDate',
    'travelTime', 'departureUtc', 'connectingFlights'
  ];
  passport_fields constant text[] := array[
    'passportNumber', 'passportIssue', 'passportExpiry', 'passportStatus',
    'passportBranch', 'passportStorageLocation', 'passportStorageLocationId'
  ];
  old_workflow jsonb;
  new_workflow jsonb;
  assignment_changed boolean;
  workflow_changed boolean;
  project_submission boolean;
  candidate_edit_allowed boolean;
  required_permission text;
begin
  candidate_edit_allowed := public.current_user_has_company_permission(
    new.company_id,
    'candidates.edit'
  );

  new_workflow := jsonb_build_object(
    'stage', coalesce(nullif(new.details ->> 'stage', ''), 'Registration'),
    'assignedProjectId', nullif(trim(new.details ->> 'assignedProjectId'), ''),
    'assignedContracts', nullif(trim(new.details ->> 'assignedContracts'), ''),
    'contracts', nullif(trim(new.details ->> 'contracts'), ''),
    'offerLetter', nullif(new.details ->> 'offerLetter', ''),
    'wakalaReceived', nullif(new.details ->> 'wakalaReceived', ''),
    'molReceived', nullif(new.details ->> 'molReceived', ''),
    'enjaz', nullif(new.details ->> 'enjaz', ''),
    'visaStatus', coalesce(nullif(new.details ->> 'visaStatus', ''), 'Pending'),
    'visaProjectId', nullif(trim(new.details ->> 'visaProjectId'), ''),
    'visaProjectName', nullif(trim(new.details ->> 'visaProjectName'), ''),
    'visaReceivedAt', nullif(new.details ->> 'visaReceivedAt', ''),
    'travelStatus', nullif(new.details ->> 'travelStatus', ''),
    'ticketNumber', nullif(trim(new.details ->> 'ticketNumber'), ''),
    'bookingReference', nullif(trim(new.details ->> 'bookingReference'), ''),
    'travelDate', nullif(new.details ->> 'travelDate', ''),
    'travelTime', nullif(new.details ->> 'travelTime', ''),
    'departureUtc', nullif(new.details ->> 'departureUtc', ''),
    'connectingFlights', coalesce(new.details -> 'connectingFlights', '[]'::jsonb),
    'visaLocked', coalesce(new.visa_locked, false)
  );

  if tg_op = 'INSERT' then
    assignment_changed :=
      nullif(trim(new.details ->> 'assignedProjectId'), '') is not null
      or nullif(trim(new.details ->> 'assignedContracts'), '') is not null
      or nullif(trim(new.details ->> 'contracts'), '') is not null;
    workflow_changed :=
      coalesce(nullif(new.details ->> 'stage', ''), 'Registration') <> 'Registration'
      or coalesce(new.visa_locked, false)
      or nullif(new.details ->> 'offerLetter', '') is not null
      or nullif(new.details ->> 'wakalaReceived', '') is not null
      or nullif(new.details ->> 'molReceived', '') is not null
      or nullif(new.details ->> 'enjaz', '') is not null
      or coalesce(nullif(new.details ->> 'visaStatus', ''), 'Pending') <> 'Pending'
      or nullif(new.details ->> 'visaProjectId', '') is not null
      or nullif(new.details ->> 'visaProjectName', '') is not null
      or nullif(new.details ->> 'visaReceivedAt', '') is not null
      or nullif(new.details ->> 'travelStatus', '') is not null
      or nullif(new.details ->> 'ticketNumber', '') is not null
      or nullif(new.details ->> 'bookingReference', '') is not null
      or nullif(new.details ->> 'travelDate', '') is not null
      or nullif(new.details ->> 'travelTime', '') is not null
      or nullif(new.details ->> 'departureUtc', '') is not null
      or coalesce(new.details -> 'connectingFlights', '[]'::jsonb) <> '[]'::jsonb;

    if not workflow_changed and not assignment_changed then
      return new;
    end if;

    if current_user in ('authenticated', 'anon') then
      raise exception 'Create candidates at Registration and use the workflow actions for stage changes.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  if current_setting('app.passport_custody_action', true) = 'on'
    and public.current_user_has_company_permission(new.company_id, 'passport.edit')
    and lower(trim(coalesce(old.details ->> 'passportStatus', ''))) in ('withdrawn', 'transferred')
    and lower(trim(coalesce(new.details ->> 'passportStatus', ''))) = 'available'
    and coalesce(nullif(new.details ->> 'stage', ''), 'Registration') = 'Registration'
    and nullif(current_setting('app.passport_restoration_prior_status_at', true), '')::timestamptz
      <= now() - interval '30 days'
    and (to_jsonb(old) - array['details', 'updated_at', 'updated_by'])
      is not distinct from (to_jsonb(new) - array['details', 'updated_at', 'updated_by'])
    and (coalesce(old.details, '{}'::jsonb) - array[
      'passportNumber', 'passportIssue', 'passportExpiry', 'passportStatus',
      'passportBranch', 'passportStorageLocation', 'passportStorageLocationId', 'stage'
    ]) is not distinct from (coalesce(new.details, '{}'::jsonb) - array[
      'passportNumber', 'passportIssue', 'passportExpiry', 'passportStatus',
      'passportBranch', 'passportStorageLocation', 'passportStorageLocationId', 'stage'
    ]) then
    return new;
  end if;

  if current_setting('app.passport_custody_action', true) = 'on'
    and public.current_user_has_company_permission(new.company_id, 'passport.edit')
    and (to_jsonb(old) - array['details', 'updated_at', 'updated_by'])
      is not distinct from (to_jsonb(new) - array['details', 'updated_at', 'updated_by'])
    and (coalesce(old.details, '{}'::jsonb) - passport_fields)
      is not distinct from (coalesce(new.details, '{}'::jsonb) - passport_fields) then
    return new;
  end if;

  if current_setting('app.passport_withdrawal_action', true) = 'on'
    and lower(trim(coalesce(new.details ->> 'stage', ''))) = 'withdrawn'
    and exists (
      select 1
      from public.candidate_passport_withdrawal_requests request
      where request.company_id = new.company_id
        and request.candidate_id = new.id
        and request.status = 'completed'
        and request.released_by = (select auth.uid())
    )
    and (to_jsonb(old) - array['details', 'updated_at', 'updated_by'])
      is not distinct from (to_jsonb(new) - array['details', 'updated_at', 'updated_by'])
    and (coalesce(old.details, '{}'::jsonb) - array[
      'stage', 'assignedProjectId', 'assignedContracts', 'contracts', 'passportStatus'
    ]) is not distinct from (coalesce(new.details, '{}'::jsonb) - array[
      'stage', 'assignedProjectId', 'assignedContracts', 'contracts', 'passportStatus'
    ]) then
    return new;
  end if;

  old_workflow := jsonb_build_object(
    'stage', coalesce(nullif(old.details ->> 'stage', ''), 'Registration'),
    'assignedProjectId', nullif(trim(old.details ->> 'assignedProjectId'), ''),
    'assignedContracts', nullif(trim(old.details ->> 'assignedContracts'), ''),
    'contracts', nullif(trim(old.details ->> 'contracts'), ''),
    'offerLetter', nullif(old.details ->> 'offerLetter', ''),
    'wakalaReceived', nullif(old.details ->> 'wakalaReceived', ''),
    'molReceived', nullif(old.details ->> 'molReceived', ''),
    'enjaz', nullif(old.details ->> 'enjaz', ''),
    'visaStatus', coalesce(nullif(old.details ->> 'visaStatus', ''), 'Pending'),
    'visaProjectId', nullif(trim(old.details ->> 'visaProjectId'), ''),
    'visaProjectName', nullif(trim(old.details ->> 'visaProjectName'), ''),
    'visaReceivedAt', nullif(old.details ->> 'visaReceivedAt', ''),
    'travelStatus', nullif(old.details ->> 'travelStatus', ''),
    'ticketNumber', nullif(trim(old.details ->> 'ticketNumber'), ''),
    'bookingReference', nullif(trim(old.details ->> 'bookingReference'), ''),
    'travelDate', nullif(old.details ->> 'travelDate', ''),
    'travelTime', nullif(old.details ->> 'travelTime', ''),
    'departureUtc', nullif(old.details ->> 'departureUtc', ''),
    'connectingFlights', coalesce(old.details -> 'connectingFlights', '[]'::jsonb),
    'visaLocked', coalesce(old.visa_locked, false)
  );

  assignment_changed :=
    nullif(trim(old.details ->> 'assignedProjectId'), '')
      is distinct from nullif(trim(new.details ->> 'assignedProjectId'), '')
    or nullif(trim(old.details ->> 'assignedContracts'), '')
      is distinct from nullif(trim(new.details ->> 'assignedContracts'), '')
    or nullif(trim(old.details ->> 'contracts'), '')
      is distinct from nullif(trim(new.details ->> 'contracts'), '');
  workflow_changed := old_workflow is distinct from new_workflow;

  if not candidate_edit_allowed and (
    (to_jsonb(old) - array['details', 'visa_locked', 'updated_at', 'updated_by'])
      is distinct from
    (to_jsonb(new) - array['details', 'visa_locked', 'updated_at', 'updated_by'])
    or (coalesce(old.details, '{}'::jsonb) - workflow_fields)
      is distinct from
       (coalesce(new.details, '{}'::jsonb) - workflow_fields)
  ) then
    raise exception 'Candidate edit permission is required for non-workflow changes.'
      using errcode = '42501';
  end if;

  if not workflow_changed then
    return new;
  end if;

  project_submission :=
    assignment_changed
    or (
      coalesce(nullif(old.details ->> 'stage', ''), 'Registration')
        is distinct from coalesce(nullif(new.details ->> 'stage', ''), 'Registration')
      and coalesce(nullif(new.details ->> 'stage', ''), 'Registration') = 'Submitted to Project'
    );

  required_permission := case
    when project_submission then 'candidates.project_submit'
    else 'candidates.stage'
  end;
  if not public.current_user_has_company_permission(new.company_id, required_permission) then
    raise exception 'Permission % is required to update this candidate workflow.', required_permission
      using errcode = '42501';
  end if;

  if project_submission and current_user in ('authenticated', 'anon') then
    raise exception 'Project submissions must use the candidate workflow action.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop policy if exists "Authorized users can edit candidate records and workflow" on public.candidates;
create policy "Authorized users can edit candidate records and workflow"
  on public.candidates for update to authenticated
  using (
    public.current_user_has_company_permission(company_id, 'candidates.edit')
    or public.current_user_has_company_permission(company_id, 'candidates.stage')
    or public.current_user_has_company_permission(company_id, 'candidates.project_submit')
    or public.current_user_has_company_permission(company_id, 'passport.edit')
  )
  with check (
    public.current_user_has_company_permission(company_id, 'candidates.edit')
    or public.current_user_has_company_permission(company_id, 'candidates.stage')
    or public.current_user_has_company_permission(company_id, 'candidates.project_submit')
    or public.current_user_has_company_permission(company_id, 'passport.edit')
  );

create or replace function public.sync_candidate_passport_status_to_candidate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  status_label text;
  next_stage text;
begin
  status_label := case new.passport_status
    when 'available' then 'Available'
    when 'with_agent' then 'With Agent'
    when 'withdrawn' then 'Withdrawn'
    when 'transferred' then 'Transferred'
  end;
  next_stage := case
    when new.passport_status = 'withdrawn' then 'Withdrawn'
    when old.passport_status in ('withdrawn', 'transferred')
      and new.passport_status = 'available' then 'Registration'
    else null
  end;

  perform set_config('app.passport_custody_action', 'on', true);
  if new.passport_status = 'withdrawn' then
    perform set_config('app.passport_withdrawal_action', 'on', true);
  end if;

  update public.candidates candidate
  set details = coalesce(candidate.details, '{}'::jsonb) || jsonb_build_object(
        'passportStatus', status_label,
        'passportBranch', coalesce(new.storage_branch, ''),
        'passportStorageLocation', coalesce(new.storage_location, ''),
        'passportStorageLocationId', coalesce(new.storage_location_id::text, '')
      ) || case
        when next_stage is null then '{}'::jsonb
        else jsonb_build_object('stage', next_stage)
      end,
      updated_by = coalesce((select auth.uid()), candidate.updated_by),
      updated_at = now()
  where candidate.id = new.candidate_id
    and candidate.company_id = new.company_id;

  perform set_config('app.passport_custody_action', 'off', true);
  if new.passport_status = 'withdrawn' then
    perform set_config('app.passport_withdrawal_action', 'off', true);
  end if;
  return new;
end;
$$;

drop trigger if exists candidate_passports_sync_candidate_status on public.candidate_passports;
create trigger candidate_passports_sync_candidate_status
  after update on public.candidate_passports
  for each row
  when (
    old.passport_status is distinct from new.passport_status
    or old.storage_location_id is distinct from new.storage_location_id
    or old.storage_branch is distinct from new.storage_branch
    or old.storage_location is distinct from new.storage_location
  )
  execute function public.sync_candidate_passport_status_to_candidate();
revoke all on function public.sync_candidate_passport_status_to_candidate()
  from public, anon, authenticated;

create or replace function public.enforce_candidate_passport_restoration()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  previous_stage text := coalesce(old.details ->> 'stage', '');
  next_stage text := coalesce(new.details ->> 'stage', '');
  passport_record record;
  actor_id uuid := (select auth.uid());
  normalized_status text;
  is_withdrawal_action boolean;
begin
  if coalesce(old.details ->> 'passportStatus', '') is distinct from coalesce(new.details ->> 'passportStatus', '') then
    normalized_status := case lower(trim(new.details ->> 'passportStatus'))
      when 'with agent' then 'with_agent'
      else lower(trim(new.details ->> 'passportStatus'))
    end;
    if normalized_status not in ('available', 'with_agent', 'withdrawn', 'transferred') then
      raise exception 'Choose a valid passport status.'
        using errcode = '23514';
    end if;

    is_withdrawal_action :=
      normalized_status = 'withdrawn'
      and current_setting('app.passport_withdrawal_action', true) = 'on'
      and exists (
        select 1
        from public.candidate_passport_withdrawal_requests request
        where request.company_id = new.company_id
          and request.candidate_id = new.id
          and request.status = 'completed'
          and request.released_by = actor_id
      );

    if not is_withdrawal_action and not exists (
      select 1
      from public.company_memberships membership
      join public.company_roles role
        on role.id = membership.role_id and role.company_id = membership.company_id
      left join public.companies company on company.id = membership.company_id
      where membership.company_id = new.company_id
        and membership.user_id = actor_id
        and membership.status = 'active'
        and (
          company.primary_admin_user_id = actor_id
          or lower(trim(role.name)) in (
            'chairman', 'company owner / primary administrator', 'general manager', 'supervisor'
          )
        )
    ) then
      raise exception 'Only the Chairman, General Manager, or Supervisor can change passport status.'
        using errcode = '42501';
    end if;

    if not exists (
      select 1
      from public.candidate_passports passport
      where passport.candidate_id = new.id
        and passport.company_id = new.company_id
        and passport.passport_status = normalized_status
    ) then
      raise exception 'Update passport status through Passport Custody.'
        using errcode = '23514';
    end if;
  end if;

  if previous_stage = 'Withdrawn' and next_stage = 'Registration' then
    select passport_status, status_changed_at
      into passport_record
    from public.candidate_passports
    where candidate_id = new.id and company_id = new.company_id;

    if not found or passport_record.passport_status <> 'available' then
      raise exception 'The candidate passport must be restored to available before registration can resume.'
        using errcode = '23514';
    end if;

    if not exists (
      select 1
      from public.company_memberships membership
      join public.company_roles role
        on role.id = membership.role_id and role.company_id = membership.company_id
      left join public.companies company on company.id = membership.company_id
      where membership.company_id = new.company_id
        and membership.user_id = actor_id
        and membership.status = 'active'
        and (
          company.primary_admin_user_id = actor_id
          or lower(trim(role.name)) in (
            'chairman', 'company owner / primary administrator', 'general manager', 'supervisor'
          )
        )
    ) then
      raise exception 'Only the Chairman, General Manager, or Supervisor can restore a withdrawn candidate.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.register_candidate_passport_to_custody(
  requested_company_id uuid,
  requested_candidate_id uuid,
  requested_storage_location_id uuid
)
returns table (passport_id uuid, tracking_number integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  active_company_id uuid;
  candidate_record public.candidates%rowtype;
  location_record record;
  registered_passport record;
begin
  if actor_id is null then
    raise exception 'Authentication required.'
      using errcode = '42501';
  end if;

  select membership.company_id
    into active_company_id
  from public.company_memberships membership
  where membership.user_id = actor_id
    and membership.company_id = requested_company_id
    and membership.status = 'active'
  limit 1;

  if active_company_id is null
    or not public.current_user_has_company_permission(active_company_id, 'passport.edit') then
    raise exception 'Passport edit permission is required.'
      using errcode = '42501';
  end if;

  select *
    into candidate_record
  from public.candidates candidate
  where candidate.id = requested_candidate_id
    and candidate.company_id = active_company_id
  for update;

  if not found then
    raise exception 'Candidate not found in this company.'
      using errcode = 'P0002';
  end if;

  if public.candidate_is_operationally_locked(candidate_record.id) then
    raise exception 'Cancelled or withdrawn candidates cannot be added to custody.'
      using errcode = '42501';
  end if;

  select location.id, location.name, branch.id as branch_id, branch.name as branch_name
    into location_record
  from public.company_passport_storage_locations location
  join public.company_branches branch
    on branch.id = location.branch_id
    and branch.company_id = location.company_id
  where location.id = requested_storage_location_id
    and location.company_id = active_company_id
    and location.is_active
    and lower(trim(branch.status)) = 'active';

  if not found then
    raise exception 'Choose an active storage location belonging to this company.'
      using errcode = '23514';
  end if;

  if nullif(trim(coalesce(candidate_record.details ->> 'passportNumber', '')), '') is null then
    raise exception 'The candidate must have a passport number before entering custody.'
      using errcode = '23514';
  end if;

  if lower(trim(coalesce(candidate_record.details ->> 'passportStatus', ''))) = 'withdrawn'
    or lower(trim(coalesce(candidate_record.details ->> 'visaStatus', ''))) in ('cancelled', 'canceled') then
    raise exception 'This candidate is cancelled or withdrawn.'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.candidate_passports passport
    where passport.candidate_id = candidate_record.id
      and passport.company_id = active_company_id
      and passport.passport_status = 'available'
  ) then
    raise exception 'This passport is already in company custody.'
      using errcode = '23505';
  end if;

  perform set_config('app.passport_custody_action', 'on', true);
  update public.candidates
  set details = coalesce(details, '{}'::jsonb) || jsonb_build_object(
        'passportStatus', 'Available',
        'passportBranch', location_record.branch_name,
        'passportStorageLocation', location_record.name,
        'passportStorageLocationId', location_record.id::text
      ),
      updated_by = actor_id,
      updated_at = now()
  where id = candidate_record.id
    and company_id = active_company_id;
  perform set_config('app.passport_custody_action', 'off', true);

  select passport.id, passport.tracking_number
    into registered_passport
  from public.candidate_passports passport
  where passport.candidate_id = candidate_record.id
    and passport.company_id = active_company_id
    and passport.passport_status = 'available';

  if not found then
    raise exception 'Passport custody registration did not create a tracking record.'
      using errcode = '23514';
  end if;

  return query select registered_passport.id, registered_passport.tracking_number;
end;
$$;

revoke all on function public.register_candidate_passport_to_custody(uuid, uuid, uuid)
  from public, anon;
grant execute on function public.register_candidate_passport_to_custody(uuid, uuid, uuid)
  to authenticated;

create or replace function public.perform_passport_withdrawal_action(
  requested_company_id uuid,
  requested_action text,
  requested_passport_id uuid default null,
  requested_request_id uuid default null,
  requested_reason text default '',
  requested_comment text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  active_company_id uuid;
  actor_role_id uuid;
  workflow public.company_passport_withdrawal_workflows%rowtype;
  request_record public.candidate_passport_withdrawal_requests%rowtype;
  passport_record public.candidate_passports%rowtype;
  candidate_record public.candidates%rowtype;
  requester_name text;
  action_comment text := trim(coalesce(requested_comment, ''));
  passport_update_count integer;
begin
  if actor_id is null then
    raise exception 'Authentication required.'
      using errcode = '42501';
  end if;

  select membership.company_id, membership.role_id
    into active_company_id, actor_role_id
  from public.company_memberships membership
  where membership.user_id = actor_id
    and membership.company_id = requested_company_id
    and membership.status = 'active'
  limit 1;

  if active_company_id is null then
    raise exception 'Active company membership not found.'
      using errcode = '42501';
  end if;

  select *
    into workflow
  from public.company_passport_withdrawal_workflows config
  where config.company_id = active_company_id;

  if not found
    or workflow.request_role_id is null
    or workflow.approval_role_id is null
    or workflow.initiation_role_id is null then
    raise exception 'The Chairman must configure all passport withdrawal workflow roles first.'
      using errcode = '23514';
  end if;

  if requested_action = 'request' then
    if actor_role_id <> workflow.request_role_id then
      raise exception 'Your role is not assigned to request passport withdrawals.'
        using errcode = '42501';
    end if;
    if requested_passport_id is null or length(trim(coalesce(requested_reason, ''))) not between 1 and 2000 then
      raise exception 'Choose a passport and provide a withdrawal reason.'
        using errcode = '23514';
    end if;

    select *
      into passport_record
    from public.candidate_passports passport
    where passport.id = requested_passport_id
      and passport.company_id = active_company_id
    for update;
    if not found or passport_record.passport_status <> 'available' then
      raise exception 'Only passports currently in company custody can be withdrawn.'
        using errcode = '23514';
    end if;

    if public.candidate_is_operationally_locked(passport_record.candidate_id) then
      raise exception 'Cancelled or withdrawn candidates cannot start a withdrawal request.'
        using errcode = '42501';
    end if;

    select *
      into candidate_record
    from public.candidates candidate
    where candidate.id = passport_record.candidate_id
      and candidate.company_id = active_company_id;

    insert into public.candidate_passport_withdrawal_requests (
      company_id, passport_id, candidate_id, requested_by, reason
    ) values (
      active_company_id, passport_record.id, passport_record.candidate_id,
      actor_id, trim(requested_reason)
    )
    returning * into request_record;

    insert into public.candidate_passport_withdrawal_events (
      company_id, request_id, action, actor_id, comment
    ) values (
      active_company_id, request_record.id, 'request', actor_id, trim(requested_reason)
    );

    return jsonb_build_object(
      'requestId', request_record.id,
      'status', request_record.status,
      'candidateId', candidate_record.id
    );
  end if;

  if requested_request_id is null then
    raise exception 'Choose a passport withdrawal request.'
      using errcode = '23514';
  end if;

  select *
    into request_record
  from public.candidate_passport_withdrawal_requests request
  where request.id = requested_request_id
    and request.company_id = active_company_id
  for update;
  if not found then
    raise exception 'Passport withdrawal request not found.'
      using errcode = 'P0002';
  end if;

  if requested_action in ('approve', 'reject') then
    if actor_role_id <> workflow.approval_role_id then
      raise exception 'Your role is not assigned to approve passport withdrawals.'
        using errcode = '42501';
    end if;
    if request_record.status <> 'pending_approval' then
      raise exception 'This request is not waiting for approval.'
        using errcode = '23514';
    end if;
    if request_record.requested_by = actor_id then
      raise exception 'The requester cannot approve or reject their own withdrawal request.'
        using errcode = '42501';
    end if;
    if requested_action = 'reject' and action_comment = '' then
      raise exception 'Add a reason when rejecting a withdrawal request.'
        using errcode = '23514';
    end if;

    update public.candidate_passport_withdrawal_requests
    set status = case requested_action when 'approve' then 'pending_initiation' else 'rejected' end,
        approved_by = case when requested_action = 'approve' then actor_id else null end,
        approved_at = case when requested_action = 'approve' then now() else null end,
        decision_comment = action_comment,
        updated_at = now()
    where id = request_record.id;

    insert into public.candidate_passport_withdrawal_events (
      company_id, request_id, action, actor_id, comment
    ) values (
      active_company_id, request_record.id, requested_action, actor_id, action_comment
    );

    return jsonb_build_object(
      'requestId', request_record.id,
      'status', case requested_action when 'approve' then 'pending_initiation' else 'rejected' end
    );
  end if;

  if requested_action <> 'initiate'
    or actor_role_id <> workflow.initiation_role_id
    or request_record.status <> 'pending_initiation'
    or request_record.approved_by is null
    or request_record.requested_by = actor_id
    or request_record.approved_by = actor_id then
    raise exception 'This request cannot be initiated by your role or is not approved.'
      using errcode = '42501';
  end if;

  select coalesce(nullif(trim(profile.display_name), ''), 'Company user')
    into requester_name
  from public.profiles profile
  where profile.id = request_record.requested_by;
  requester_name := coalesce(requester_name, 'Company user');

  update public.candidate_passport_withdrawal_requests
  set status = 'completed',
      released_by = actor_id,
      released_at = now(),
      decision_comment = action_comment,
      updated_at = now()
  where id = request_record.id;

  insert into public.candidate_passport_withdrawal_events (
    company_id, request_id, action, actor_id, comment
  ) values (
    active_company_id, request_record.id, 'initiate', actor_id, action_comment
  );

  perform set_config('app.passport_withdrawal_action', 'on', true);
  update public.candidate_passports
  set passport_status = 'withdrawn',
      withdrawn_at = current_date,
      withdrawal_requested_by = requester_name,
      status_updated_by = actor_id
  where id = request_record.passport_id
    and company_id = active_company_id
    and passport_status = 'available';
  get diagnostics passport_update_count = row_count;
  perform set_config('app.passport_withdrawal_action', 'off', true);

  if passport_update_count = 0 then
    raise exception 'The passport is no longer available for withdrawal.'
      using errcode = '23514';
  end if;

  return jsonb_build_object(
    'requestId', request_record.id,
    'status', 'completed'
  );
end;
$$;

revoke all on function public.perform_passport_withdrawal_action(uuid, text, uuid, uuid, text, text)
  from public, anon;
grant execute on function public.perform_passport_withdrawal_action(uuid, text, uuid, uuid, text, text)
  to authenticated;