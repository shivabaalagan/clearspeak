-- Restore the public course bootstrap used by GET /api/course.
-- Students still need an authenticated, roster-linked account for student data.
drop policy if exists course_settings_anon_published_read on public.course_settings;
create policy course_settings_anon_published_read
  on public.course_settings
  for select to anon
  using (course_started);

-- Keep foreign-key deletes and joins efficient as attendance and lesson records grow.
create index if not exists attendance_entries_marked_by_idx
  on public.attendance_entries (marked_by);

create index if not exists course_settings_updated_by_idx
  on public.course_settings (updated_by);

create index if not exists schedule_entries_created_by_idx
  on public.schedule_entries (created_by);

create index if not exists student_task_submissions_schedule_entry_id_idx
  on public.student_task_submissions (schedule_entry_id);
