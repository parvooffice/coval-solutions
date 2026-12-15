-- Keep members' full evaluation reports private when they share their scores.
--
-- Before: the policy "members view shared code evaluations" let any signed-in member read the
-- WHOLE row of anyone who shared (is_public = true), including the private `report` column with
-- private-repository results and dismissed findings. Row-level security picks rows, not columns,
-- so the only safe fix is to stop exposing the table and return just the public columns.
--
-- After: other members can no longer read coval_code_evaluations directly. They call
-- coval_public_evaluations(), which returns only user_id, github_login, public_report,
-- public_signature and updated_at for members who chose to share. Owners still read and write
-- their own row, and team admins still read their active members' reports (teams migration).
-- Safe to run again.

drop policy if exists "members view shared code evaluations" on public.coval_code_evaluations;

create or replace function public.coval_public_evaluations(member uuid default null, max_rows integer default 30)
returns table (user_id uuid, github_login text, public_report jsonb, public_signature text, updated_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select evaluation.user_id, evaluation.github_login, evaluation.public_report, evaluation.public_signature, evaluation.updated_at
  from public.coval_code_evaluations evaluation
  where evaluation.is_public = true
    and evaluation.public_report is not null
    and (member is null or evaluation.user_id = member)
  order by evaluation.updated_at desc
  limit least(greatest(coalesce(max_rows, 30), 1), 50);
$$;

revoke all on function public.coval_public_evaluations(uuid, integer) from public, anon;
grant execute on function public.coval_public_evaluations(uuid, integer) to authenticated;
