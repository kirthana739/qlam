-- 0010_step7d_review_and_company_limits.sql
-- Step 7d: Review before submit, manual completion, and per-company submission limits

-- 1. Add review_approved and completed_by_user columns to applications
alter table public.applications
  add column if not exists review_approved boolean not null default false,
  add column if not exists completed_by_user boolean not null default false;

comment on column public.applications.review_approved is 'True when the user reviewed and approved the filled form proof.';
comment on column public.applications.completed_by_user is 'True when the application was manually completed by the user (e.g. after a CAPTCHA).';

-- 2. Indexes for rate limit queries and submitted status
create index if not exists idx_applications_submitted_at
  on public.applications(submitted_at)
  where submitted_at is not null;

create index if not exists idx_jobs_company_id
  on public.jobs(company_id);

-- 3. Function to count company submissions in the last rolling hour across all users
-- Counts only dry_run = false, submitted_at not null, completed_by_user = false
create or replace function public.get_company_submission_count_last_hour(
  p_company_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  select count(*)::integer
  into v_count
  from public.applications a
  join public.jobs j on j.id = a.job_id
  where j.company_id = p_company_id
    and a.run_status = 'submitted'
    and a.dry_run = false
    and a.submitted_at is not null
    and a.submitted_at >= now() - interval '1 hour'
    and a.completed_by_user = false;

  return coalesce(v_count, 0);
end;
$$;

-- 4. Permissions: Revoke from public, anon, authenticated; grant only to service_role
revoke all on function public.get_company_submission_count_last_hour(uuid) from public;
revoke all on function public.get_company_submission_count_last_hour(uuid) from anon;
revoke all on function public.get_company_submission_count_last_hour(uuid) from authenticated;
grant execute on function public.get_company_submission_count_last_hour(uuid) to service_role;
