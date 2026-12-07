-- 0012_applications_rls_readonly.sql
-- Restrict public.applications to SELECT-only for authenticated users.
-- All inserts/updates/deletes are performed server-side or in the worker using service_role.

drop policy if exists "Users can manage own applications" on public.applications;
create policy "Users can view own applications" on public.applications
  for select to authenticated using (auth.uid() = user_id);
revoke insert, update, delete on public.applications from authenticated;
