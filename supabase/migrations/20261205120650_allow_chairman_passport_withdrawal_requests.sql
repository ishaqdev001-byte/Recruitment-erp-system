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
  actor_is_chairman boolean;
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

  select exists (
    select 1
    from public.company_roles role
    left join public.companies company on company.id = role.company_id
    where role.id = actor_role_id
      and role.company_id = active_company_id
      and (
        company.primary_admin_user_id = actor_id
        or lower(trim(role.name)) in (
          'chairman', 'company owner / primary administrator'
        )
      )
  ) into actor_is_chairman;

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
    if actor_role_id <> workflow.request_role_id and not actor_is_chairman then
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