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
    exists (
      select 1 from public.companies company
      where company.id = requested_company_id
        and company.primary_admin_user_id = caller_user_id
    )
    or public.current_user_has_company_permission(requested_company_id, 'attendance.clock_for_others')
    or public.current_user_has_company_permission(requested_company_id, 'attendance.manage')
  ) then
    raise exception 'Permission to record staff attendance required' using errcode = '42501';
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
