insert into public.permissions (code, description)
values
  ('attendance.clock_for_others', 'Record check-in and check-out for other staff'),
  ('attendance.edit', 'Edit saved staff attendance records')
on conflict (code) do update
set description = excluded.description;

insert into public.role_permissions (role_id, company_id, permission_code)
select role.id, role.company_id, 'attendance.clock_for_others'
from public.company_roles role
where role.name in ('General Manager', 'Supervisor')
on conflict (role_id, permission_code) do nothing;

create or replace function public.seed_attendance_clock_for_others_permission()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.name in ('General Manager', 'Supervisor') then
    insert into public.role_permissions (role_id, company_id, permission_code)
    values (new.id, new.company_id, 'attendance.clock_for_others')
    on conflict (role_id, permission_code) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists company_roles_seed_attendance_clock_for_others
  on public.company_roles;
create trigger company_roles_seed_attendance_clock_for_others
  after insert or update of name on public.company_roles
  for each row
  execute function public.seed_attendance_clock_for_others_permission();
revoke all on function public.seed_attendance_clock_for_others_permission()
  from public, anon, authenticated;

alter table public.attendance_records
  add column if not exists created_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_by uuid references auth.users (id) on delete set null;

update public.attendance_records
set created_by = coalesce(created_by, employee_id),
    updated_by = coalesce(updated_by, employee_id)
where created_by is null or updated_by is null;

create or replace function public.set_attendance_record_attribution()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select auth.uid()), new.created_by, new.employee_id);
    new.updated_by := coalesce((select auth.uid()), new.updated_by, new.created_by);
  else
    new.created_by := old.created_by;
    new.updated_by := coalesce((select auth.uid()), new.updated_by, old.updated_by);
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists attendance_records_set_attribution
  on public.attendance_records;
create trigger attendance_records_set_attribution
  before insert or update on public.attendance_records
  for each row
  execute function public.set_attendance_record_attribution();

alter table public.leave_requests
  add column if not exists created_by uuid references auth.users (id) on delete set null,
  add column if not exists updated_by uuid references auth.users (id) on delete set null;

update public.leave_requests
set created_by = coalesce(created_by, employee_id),
    updated_by = coalesce(
      updated_by,
      final_reviewer_id,
      manager_id,
      supervisor_id,
      reviewed_by,
      employee_id
    )
where created_by is null or updated_by is null;

create or replace function public.set_leave_request_attribution()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := coalesce((select auth.uid()), new.created_by, new.employee_id);
    new.updated_by := coalesce((select auth.uid()), new.updated_by, new.created_by);
  else
    new.created_by := old.created_by;
    new.updated_by := coalesce((select auth.uid()), new.updated_by, old.updated_by);
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists leave_requests_set_attribution
  on public.leave_requests;
create trigger leave_requests_set_attribution
  before insert or update on public.leave_requests
  for each row
  execute function public.set_leave_request_attribution();

create or replace function public.record_attendance_action_for_employee(
  requested_company_id uuid,
  requested_employee_id uuid,
  requested_action text,
  requested_comment text
)
returns public.attendance_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_user_id uuid := (select auth.uid());
  work_day date := (now() at time zone 'Africa/Kampala')::date;
  attendance_record public.attendance_records%rowtype;
begin
  if caller_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if requested_employee_id is null
    or requested_action is null
    or requested_action not in ('check-in', 'check-out') then
    raise exception 'Choose an employee and attendance action' using errcode = '22023';
  end if;
  if requested_comment is null or length(btrim(requested_comment)) not between 1 and 1000 then
    raise exception 'Add a comment between 1 and 1,000 characters' using errcode = '22023';
  end if;
  if not (
    public.current_user_has_company_permission(requested_company_id, 'attendance.clock_for_others')
    or public.current_user_has_company_permission(requested_company_id, 'attendance.manage')
  ) then
    raise exception 'Permission to record staff attendance required' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.companies company
    where company.id = requested_company_id
      and company.primary_admin_user_id = caller_user_id
  ) then
    raise exception 'The company Chairman cannot record staff attendance' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.company_memberships membership
    where membership.company_id = requested_company_id
      and membership.user_id = requested_employee_id
      and membership.status = 'active'
  ) then
    raise exception 'Choose an active company staff member' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.companies company
    where company.id = requested_company_id
      and company.primary_admin_user_id = requested_employee_id
  ) then
    raise exception 'The company Chairman is not an attendance staff member' using errcode = '42501';
  end if;
  if not public.company_attendance_day_is_open(requested_company_id, work_day) then
    raise exception 'The office is closed today; attendance cannot be recorded' using errcode = '22023';
  end if;

  if requested_action = 'check-in' then
    insert into public.attendance_records (
      company_id, employee_id, work_date, check_in_at, check_in_comment, status
    ) values (
      requested_company_id, requested_employee_id, work_day, now(), btrim(requested_comment), 'present'
    )
    on conflict (company_id, employee_id, work_date) do nothing
    returning * into attendance_record;
    if not found then
      raise exception 'Attendance has already been recorded for today' using errcode = '23505';
    end if;
    return attendance_record;
  end if;

  update public.attendance_records
  set check_out_at = now(), check_out_comment = btrim(requested_comment)
  where company_id = requested_company_id
    and employee_id = requested_employee_id
    and work_date = work_day
    and status = 'present'
    and check_out_at is null
  returning * into attendance_record;
  if not found then
    raise exception 'No active check-in was found for this employee today' using errcode = 'P0002';
  end if;
  return attendance_record;
end;
$$;

revoke all on function public.record_attendance_action_for_employee(uuid, uuid, text, text)
  from public, anon;
grant execute on function public.record_attendance_action_for_employee(uuid, uuid, text, text)
  to authenticated;

create or replace function public.update_attendance_record(
  requested_company_id uuid,
  requested_record_id uuid,
  requested_check_in_time time,
  requested_check_out_time time,
  requested_check_in_comment text,
  requested_check_out_comment text
)
returns public.attendance_records
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_user_id uuid := (select auth.uid());
  attendance_record public.attendance_records%rowtype;
begin
  if caller_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if requested_check_in_time is null
    or requested_check_in_comment is null
    or requested_check_out_comment is null
    or length(requested_check_in_comment) > 1000
    or length(requested_check_out_comment) > 1000 then
    raise exception 'Enter valid attendance times and comments' using errcode = '22023';
  end if;
  if not public.current_user_has_company_permission(requested_company_id, 'attendance.edit') then
    raise exception 'Attendance edit permission required' using errcode = '42501';
  end if;

  update public.attendance_records
  set check_in_at = make_timestamptz(
        extract(year from work_date)::integer,
        extract(month from work_date)::integer,
        extract(day from work_date)::integer,
        extract(hour from requested_check_in_time)::integer,
        extract(minute from requested_check_in_time)::integer,
        0,
        'Africa/Kampala'
      ),
      check_out_at = case
        when requested_check_out_time is null then null
        else make_timestamptz(
          extract(year from work_date)::integer,
          extract(month from work_date)::integer,
          extract(day from work_date)::integer,
          extract(hour from requested_check_out_time)::integer,
          extract(minute from requested_check_out_time)::integer,
          0,
          'Africa/Kampala'
        )
      end,
      check_in_comment = btrim(requested_check_in_comment),
      check_out_comment = btrim(requested_check_out_comment)
  where id = requested_record_id
    and company_id = requested_company_id
    and status = 'present'
    and work_date <= (now() at time zone 'Africa/Kampala')::date
    and (requested_check_out_time is null or requested_check_out_time >= requested_check_in_time)
  returning * into attendance_record;

  if not found then
    raise exception 'Attendance record not found or the edited times are invalid' using errcode = '22023';
  end if;
  return attendance_record;
end;
$$;

revoke all on function public.update_attendance_record(uuid, uuid, time, time, text, text)
  from public, anon;
grant execute on function public.update_attendance_record(uuid, uuid, time, time, text, text)
  to authenticated;