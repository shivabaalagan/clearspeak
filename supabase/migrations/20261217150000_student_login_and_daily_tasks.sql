alter table public.students add column if not exists email text;
create unique index if not exists students_email_lower_uidx
  on public.students (lower(email)) where email is not null;

create or replace function private.current_clearspeak_student_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id
  from public.students s
  where auth.uid() is not null
    and s.active
    and s.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  limit 1;
$$;
revoke all on function private.current_clearspeak_student_id() from public, anon;
grant execute on function private.current_clearspeak_student_id() to authenticated;

drop policy if exists course_settings_published_read on public.course_settings;
create policy course_settings_published_read on public.course_settings
  for select to authenticated
  using (
    course_started
    and (
      (select private.is_clearspeak_admin())
      or (select private.current_clearspeak_student_id()) is not null
    )
  );

drop policy if exists schedule_published_read on public.schedule_entries;
create policy schedule_published_read on public.schedule_entries
  for select to authenticated
  using (
    published
    and (
      (select private.is_clearspeak_admin())
      or (
        (select private.current_clearspeak_student_id()) is not null
        and lesson_date = (now() at time zone 'Asia/Kolkata')::date
      )
    )
  );

create policy students_self_read on public.students
  for select to authenticated
  using (
    active
    and email = lower(coalesce(auth.jwt() ->> 'email', ''))
    and auth.uid() is not null
  );

create table if not exists public.student_task_submissions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  schedule_entry_id uuid not null references public.schedule_entries(id) on delete cascade,
  class_name text not null check (class_name = 'CSE-D'),
  completion_date date not null,
  response text not null check (char_length(response) between 1 and 5000),
  completed_at timestamptz not null default now(),
  unique (student_id, schedule_entry_id)
);
create index if not exists student_task_submissions_date_idx
  on public.student_task_submissions (completion_date, class_name);
alter table public.student_task_submissions enable row level security;
grant select, insert, update, delete on public.student_task_submissions to authenticated;

create policy student_task_submissions_self_read on public.student_task_submissions
  for select to authenticated
  using (student_id = (select private.current_clearspeak_student_id()));
create policy student_task_submissions_self_insert on public.student_task_submissions
  for insert to authenticated
  with check (
    student_id = (select private.current_clearspeak_student_id())
    and completion_date = (now() at time zone 'Asia/Kolkata')::date
    and exists (
      select 1
      from public.schedule_entries e
      where e.id = schedule_entry_id
        and e.published
        and e.class_name = 'CSE-D'
        and e.lesson_date = (now() at time zone 'Asia/Kolkata')::date
    )
  );
create policy student_task_submissions_admin_manage on public.student_task_submissions
  for all to authenticated
  using ((select private.is_clearspeak_admin()))
  with check ((select private.is_clearspeak_admin()));
