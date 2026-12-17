create extension if not exists pgcrypto;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create table if not exists public.admin_allowlist (
  email text primary key check (email = lower(trim(email))),
  created_at timestamptz not null default now()
);
alter table public.admin_allowlist enable row level security;
revoke all on public.admin_allowlist from public, anon, authenticated;
grant select on public.admin_allowlist to authenticated;
create policy admin_allowlist_self_read on public.admin_allowlist
  for select to authenticated
  using (email = lower(coalesce(auth.jwt() ->> 'email', '')));

create or replace function private.is_clearspeak_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select auth.uid()) is not null and exists (
    select 1
    from public.admin_allowlist a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  ), false);
$$;
revoke all on function private.is_clearspeak_admin() from public, anon;
grant execute on function private.is_clearspeak_admin() to authenticated;

create table if not exists public.course_settings (
  id smallint primary key default 1 check (id = 1),
  class_name text not null default 'CSE-D' check (class_name = 'CSE-D'),
  syllabus_code text not null default '23ENP101' check (syllabus_code = '23ENP101'),
  accent text not null default 'en-GB' check (accent in ('en-GB', 'en-US')),
  level text not null default 'Beginner' check (level in ('Beginner', 'Medium', 'Advanced')),
  course_started boolean not null default false,
  start_date date,
  class_time time,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.course_settings (id) values (1) on conflict (id) do nothing;
alter table public.course_settings enable row level security;
grant select on public.course_settings to anon, authenticated;
grant insert, update, delete on public.course_settings to authenticated;
create policy course_settings_published_read on public.course_settings
  for select to anon, authenticated using (course_started);
create policy course_settings_admin_manage on public.course_settings
  for all to authenticated
  using ((select private.is_clearspeak_admin()))
  with check ((select private.is_clearspeak_admin()));

create table if not exists public.schedule_entries (
  id uuid primary key default gen_random_uuid(),
  class_name text not null check (class_name = 'CSE-D'),
  syllabus_code text not null check (syllabus_code = '23ENP101'),
  lesson_date date not null,
  lesson_time time not null,
  unit text not null check (char_length(unit) between 1 and 80),
  title text not null check (char_length(title) between 1 and 120),
  published boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (class_name, lesson_date, lesson_time)
);
create index if not exists schedule_entries_public_date_idx on public.schedule_entries (published, lesson_date, lesson_time);
alter table public.schedule_entries enable row level security;
grant select on public.schedule_entries to anon, authenticated;
grant insert, update, delete on public.schedule_entries to authenticated;
create policy schedule_published_read on public.schedule_entries
  for select to anon, authenticated using (published);
create policy schedule_admin_manage on public.schedule_entries
  for all to authenticated
  using ((select private.is_clearspeak_admin()))
  with check ((select private.is_clearspeak_admin()));

create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  register_number text not null unique check (char_length(register_number) between 1 and 32),
  full_name text not null check (char_length(full_name) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.students enable row level security;
grant select, insert, update, delete on public.students to authenticated;
create policy students_admin_manage on public.students
  for all to authenticated
  using ((select private.is_clearspeak_admin()))
  with check ((select private.is_clearspeak_admin()));

create table if not exists public.attendance_entries (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  class_name text not null check (class_name = 'CSE-D'),
  attendance_date date not null,
  status text not null check (status in ('Present', 'Absent')),
  marked_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (student_id, class_name, attendance_date)
);
create index if not exists attendance_entries_date_class_idx on public.attendance_entries (class_name, attendance_date);
alter table public.attendance_entries enable row level security;
grant select, insert, update, delete on public.attendance_entries to authenticated;
create policy attendance_admin_manage on public.attendance_entries
  for all to authenticated
  using ((select private.is_clearspeak_admin()))
  with check ((select private.is_clearspeak_admin()));
