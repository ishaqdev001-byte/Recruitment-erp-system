create or replace function public.current_user_can_see_branch(
  requested_company_id uuid,
  row_branch_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    public.current_user_is_main_branch_user(requested_company_id)
    or exists (
      select 1
      from public.company_memberships membership
      left join public.company_branches branch
        on branch.id = membership.branch_id
        and branch.company_id = membership.company_id
      where membership.user_id = (select auth.uid())
        and membership.company_id = requested_company_id
        and membership.status = 'active'
        and (
          membership.branch_id is null
          or branch.is_main_branch = true
          or membership.branch_id = row_branch_id
        )
    );
$$;