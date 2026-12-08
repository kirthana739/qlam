-- 0013_tighten_user_write_access.sql
-- Tighten authenticated user write access on matches, tailored_resumes, profiles, and resumes.
-- Re-runnable: drops existing policies/constraints before recreating them.

-- 1. public.matches: read-only for authenticated (no insert, update, delete, or column grants)
drop policy if exists "Users can manage own matches" on public.matches;
drop policy if exists "Users can view own matches" on public.matches;
drop policy if exists "Users can update own match status" on public.matches;
create policy "Users can view own matches" on public.matches
  for select to authenticated
  using (auth.uid() = user_id);
revoke insert, update, delete on public.matches from authenticated;

-- 2. public.tailored_resumes: read-only for authenticated (no insert, update, delete, or column grants)
drop policy if exists "Users can manage own tailored resumes" on public.tailored_resumes;
drop policy if exists "Users can view own tailored resumes" on public.tailored_resumes;
drop policy if exists "Users can approve own tailored resumes" on public.tailored_resumes;
create policy "Users can view own tailored resumes" on public.tailored_resumes
  for select to authenticated
  using (auth.uid() = user_id);
revoke insert, update, delete on public.tailored_resumes from authenticated;

-- 3. public.profiles: SELECT + column-scoped UPDATE on user-editable fields only
drop policy if exists "Users can manage own profiles" on public.profiles;
drop policy if exists "Users can view own profiles" on public.profiles;
drop policy if exists "Users can update own editable profile fields" on public.profiles;
create policy "Users can view own profiles" on public.profiles
  for select to authenticated
  using (auth.uid() = user_id);
create policy "Users can update own editable profile fields" on public.profiles
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
revoke insert, update, delete on public.profiles from authenticated;
grant update (
  name,
  phone,
  city,
  links,
  work_authorization,
  needs_sponsorship,
  notice_period_days,
  expected_salary,
  preferences,
  onboarding_done,
  match_requested_at
) on public.profiles to authenticated;

-- 4. public.resumes: CHECK constraint on file_path, SELECT + UPDATE (parsed) only
alter table public.resumes
  drop constraint if exists resumes_file_path_owner_folder_check;
alter table public.resumes
  add constraint resumes_file_path_owner_folder_check
  check (
    file_path like user_id::text || '/%'
    and position('..' in file_path) = 0
    and position('\' in file_path) = 0
    and length(file_path) > length(user_id::text) + 1
  );

drop policy if exists "Users can manage own resumes" on public.resumes;
drop policy if exists "Users can view own resumes" on public.resumes;
drop policy if exists "Users can update own parsed resume" on public.resumes;
create policy "Users can view own resumes" on public.resumes
  for select to authenticated
  using (auth.uid() = user_id);
create policy "Users can update own parsed resume" on public.resumes
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);
revoke insert, update, delete on public.resumes from authenticated;
grant update (parsed) on public.resumes to authenticated;
