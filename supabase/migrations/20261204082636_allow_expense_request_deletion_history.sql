alter table public.approval_history
  drop constraint if exists approval_history_action_check;

alter table public.approval_history
  add constraint approval_history_action_check
  check (action in ('submitted', 'approved', 'rejected', 'noted', 'deleted'));