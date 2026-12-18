-- Match Supabase's init-plan recommendation exactly for stable JWT claim reads.
begin;

drop policy if exists admin_allowlist_self_read on public.admin_allowlist;
create policy admin_allowlist_self_read
  on public.admin_allowlist
  for select to authenticated
  using (email = lower(coalesce(((select auth.jwt()) ->> 'email'), '')));

drop policy if exists students_self_read on public.students;
create policy students_self_read
  on public.students
  for select to authenticated
  using (
    active
    and email = lower(coalesce(((select auth.jwt()) ->> 'email'), ''))
    and (select auth.uid()) is not null
  );

commit;
