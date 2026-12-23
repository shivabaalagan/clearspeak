-- Keep the existing course and its members together. Each login belongs to one college.
alter table public.course_settings drop constraint course_settings_id_check,
  drop constraint course_settings_class_name_check,
  drop constraint course_settings_pkey,
  add column workspace_id uuid not null default gen_random_uuid() primary key,
  add column college_name text not null default 'CSE-D' check (length(btrim(college_name)) between 2 and 100),
  add constraint class_format check (class_name ~ '^[a-zA-Z0-9][a-zA-Z0-9 ._/-]{0,39}$'),
  add unique(workspace_id,class_name);

do $$
declare t text; initial uuid;
begin
  select workspace_id into strict initial from public.course_settings;
  foreach t in array array['admin_allowlist','students','attendance_entries','schedule_entries','student_task_submissions'] loop
    execute format('alter table public.%I add column workspace_id uuid references public.course_settings(workspace_id)',t);
    execute format('update public.%I set workspace_id=$1',t) using initial;
    execute format('alter table public.%I alter column workspace_id set not null',t);
    execute format('create index %I on public.%I(workspace_id)',t||'_workspace_idx',t);
  end loop;
end $$;
alter table public.admin_allowlist add column can_provision boolean not null default false;
update public.admin_allowlist set can_provision=true;
alter table public.students drop constraint students_register_number_key,
  add unique (workspace_id,register_number), add unique (workspace_id,id),
  add constraint canonical_student_email check (email is null or (email=lower(trim(email)) and length(email) between 5 and 254));
alter table public.schedule_entries drop constraint schedule_entries_class_name_check,
  drop constraint schedule_entries_class_name_lesson_date_lesson_time_key,
  add unique(workspace_id,lesson_date,lesson_time), add unique(workspace_id,id),
  add foreign key(workspace_id,class_name) references public.course_settings(workspace_id,class_name),
  add column material text not null default '' check(length(material)<=4000),
  add column prompt text not null default '' check(length(prompt)<=1000),
  add column assessment text check(assessment in ('beginner','medium1','medium2'));
alter table public.attendance_entries drop constraint attendance_entries_class_name_check,
  add foreign key(workspace_id,class_name) references public.course_settings(workspace_id,class_name),
  add foreign key(workspace_id,student_id) references public.students(workspace_id,id);
alter table public.student_task_submissions drop constraint student_task_submissions_class_name_check,
  drop constraint student_task_submissions_schedule_entry_id_fkey,
  add foreign key(workspace_id,class_name) references public.course_settings(workspace_id,class_name),
  add foreign key(workspace_id,student_id) references public.students(workspace_id,id),
  add foreign key(workspace_id,schedule_entry_id) references public.schedule_entries(workspace_id,id) on delete restrict,
  add column score smallint check(score between 0 and 10),
  add column attempt_count smallint not null default 1 check(attempt_count between 1 and 3);
create index submission_lesson on public.student_task_submissions(workspace_id,schedule_entry_id);
create index submission_learner on public.student_task_submissions(workspace_id,student_id);
create index attendance_learner on public.attendance_entries(workspace_id,student_id);
create index attendance_course on public.attendance_entries(workspace_id,class_name);
create index submission_course on public.student_task_submissions(workspace_id,class_name);
create index schedule_course on public.schedule_entries(workspace_id,class_name);

-- Only a verified, still active Auth session may resolve a membership.
create function private.cs_identity() returns text language sql stable security definer set search_path='' as $$
  select lower(u.email) from auth.users u join auth.sessions s on s.user_id=u.id
  where u.id=auth.uid() and s.id=(auth.jwt()->>'session_id')::uuid
    and u.email_confirmed_at is not null and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<now())
    and lower(u.email)=lower(auth.jwt()->>'email')
$$;
create function private.cs_admin() returns uuid language sql stable security definer set search_path='' as $$
  select a.workspace_id from public.admin_allowlist a where a.email=(select private.cs_identity())
$$;
create or replace function private.current_clearspeak_student_id() returns uuid language sql stable security definer set search_path='' as $$
  select s.id from public.students s where s.active and s.email=(select private.cs_identity()) and (select private.cs_admin()) is null
$$;
create function private.cs_student() returns uuid language sql stable security definer set search_path='' as $$
  select workspace_id from public.students where id=(select private.current_clearspeak_student_id())
$$;
revoke all on function private.cs_identity(),private.cs_admin(),private.cs_student(),private.current_clearspeak_student_id() from public,anon;
grant execute on function private.cs_identity(),private.cs_admin(),private.cs_student(),private.current_clearspeak_student_id() to authenticated;

-- Remove the original single-course access rules, including anonymous course reads.
drop policy if exists course_settings_admin_manage on public.course_settings;
drop policy if exists course_settings_published_read on public.course_settings;
drop policy if exists course_settings_anon_published_read on public.course_settings;
drop policy if exists schedule_admin_manage on public.schedule_entries;
drop policy if exists schedule_published_read on public.schedule_entries;
drop policy if exists schedule_anon_published_read on public.schedule_entries;
drop policy if exists students_admin_manage on public.students;
drop policy if exists students_self_read on public.students;
drop policy if exists attendance_admin_manage on public.attendance_entries;
drop policy if exists admin_allowlist_self_read on public.admin_allowlist;
drop policy if exists student_task_submissions_admin_manage on public.student_task_submissions;
drop policy if exists student_task_submissions_self_read on public.student_task_submissions;
drop policy if exists student_task_submissions_self_insert on public.student_task_submissions;
revoke all on public.course_settings,public.students,public.schedule_entries,public.attendance_entries,public.admin_allowlist,public.student_task_submissions from public,anon,authenticated;
grant select on public.course_settings,public.students,public.schedule_entries,public.attendance_entries,public.admin_allowlist,public.student_task_submissions to authenticated;
grant update(accent,level,course_started,updated_at,updated_by) on public.course_settings to authenticated;
grant insert(workspace_id,register_number,full_name,email),update(email,active) on public.students to authenticated;
grant insert,update(published),delete on public.schedule_entries to authenticated;
grant insert,update on public.attendance_entries to authenticated;
create policy my_role on public.admin_allowlist for select to authenticated using(email=(select private.cs_identity()));
create policy my_college on public.course_settings for select to authenticated using(workspace_id=(select private.cs_admin()) or workspace_id=(select private.cs_student()));
create policy edit_college on public.course_settings for update to authenticated using(workspace_id=(select private.cs_admin())) with check(workspace_id=(select private.cs_admin()) and updated_by=(select auth.uid()));
create policy read_roster on public.students for select to authenticated using(workspace_id=(select private.cs_admin()) or id=(select private.current_clearspeak_student_id()));
create policy enroll on public.students for insert to authenticated with check(workspace_id=(select private.cs_admin()));
create policy edit_roster on public.students for update to authenticated using(workspace_id=(select private.cs_admin())) with check(workspace_id=(select private.cs_admin()));
create policy read_lessons on public.schedule_entries for select to authenticated using(
  workspace_id=(select private.cs_admin()) or (workspace_id=(select private.cs_student()) and published
  and lesson_date=(now() at time zone 'Asia/Kolkata')::date and lesson_time<=(now() at time zone 'Asia/Kolkata')::time
  and workspace_id in (select c.workspace_id from public.course_settings c where course_started)));
create policy plan on public.schedule_entries for insert to authenticated with check(workspace_id=(select private.cs_admin()) and created_by=(select auth.uid()) and not published);
create policy release on public.schedule_entries for update to authenticated using(workspace_id=(select private.cs_admin())) with check(workspace_id=(select private.cs_admin()));
create policy remove_lesson on public.schedule_entries for delete to authenticated using(workspace_id=(select private.cs_admin()));
create policy read_attendance on public.attendance_entries for select to authenticated using(workspace_id=(select private.cs_admin()) or student_id=(select private.current_clearspeak_student_id()));
create policy take_attendance on public.attendance_entries for insert to authenticated with check(workspace_id=(select private.cs_admin()) and marked_by=(select auth.uid()));
create policy change_attendance on public.attendance_entries for update to authenticated using(workspace_id=(select private.cs_admin())) with check(workspace_id=(select private.cs_admin()) and marked_by=(select auth.uid()));
create policy read_work on public.student_task_submissions for select to authenticated using(workspace_id=(select private.cs_admin()) or student_id=(select private.current_clearspeak_student_id()));

-- The initial administrators can provision a college without reading its academic records.
create function private.cs_create_college(college text, cohort text, administrator text) returns void
language plpgsql security definer set search_path='' as $$
declare wid uuid; addr text:=lower(trim(administrator));
begin
  if auth.uid() is null or not exists(select 1 from public.admin_allowlist where email=private.cs_identity() and can_provision) then
    raise insufficient_privilege using message='Platform administrator access required';
  end if;
  if addr !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or length(addr)>254 or trim(college)='' or trim(cohort)='' then
    raise sqlstate '22023' using message='Invalid workspace details';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(addr,0));
  if exists(select 1 from public.students where email=addr) then raise unique_violation using message='Email unavailable'; end if;
  insert into public.course_settings(college_name,class_name,updated_by) values(trim(college),trim(cohort),auth.uid()) returning workspace_id into wid;
  insert into public.admin_allowlist(email,workspace_id,can_provision) values(addr,wid,false);
end $$;
create function public.create_college(college text,cohort text,administrator text) returns void
language sql security invoker set search_path='' as $$select private.cs_create_college(college,cohort,administrator)$$;

create function private.cs_guard_email() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.email is not null then
    perform pg_advisory_xact_lock(hashtextextended(new.email,0));
    if exists(select 1 from public.admin_allowlist where email=new.email) then
      raise unique_violation using message='Email unavailable';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.cs_guard_email() from public, anon, authenticated;
create trigger roster_email before insert or update of email on public.students for each row execute function private.cs_guard_email();

-- RLS is applied to all statements in these invoker functions.
create function public.publish_course(running boolean) returns void language plpgsql security invoker set search_path='' as $$
declare wid uuid:=private.cs_admin();
begin
  if wid is null then raise insufficient_privilege; end if;
  perform 1 from public.course_settings where workspace_id=wid for update;
  if running then
    update public.schedule_entries set published=true where workspace_id=wid and not published;
    if not exists(select 1 from public.schedule_entries where workspace_id=wid and published) then
      raise sqlstate '22023' using message='Add a lesson first';
    end if;
  end if;
  update public.course_settings set course_started=running,updated_by=auth.uid(),updated_at=now() where workspace_id=wid;
end $$;
create function public.import_learners(learners jsonb) returns integer language plpgsql security invoker set search_path='' as $$
declare wid uuid:=private.cs_admin(); item jsonb; reg text; addr text; student_name text;
begin
  if wid is null then raise insufficient_privilege; end if;
  if jsonb_typeof(learners)<>'array' or jsonb_array_length(learners) not between 1 and 250 then raise sqlstate '22023'; end if;
  for item in select value from jsonb_array_elements(learners) loop
    reg:=upper(trim(item->>'registerNumber')); addr:=nullif(lower(trim(item->>'email')),''); student_name:=trim(item->>'name');
    if reg is null or reg !~ '^[A-Z0-9][A-Z0-9._/-]{0,31}$' or coalesce(student_name,'')='' or
        (addr is not null and addr !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$') then raise sqlstate '22023'; end if;
    -- Bulk operations never reassign a linked student or overwrite a name.
    insert into public.students(workspace_id,register_number,full_name,email) values(wid,reg,student_name,addr)
    on conflict(workspace_id,register_number) do update set email=excluded.email
    where lower(trim(students.full_name))=lower(excluded.full_name) and (students.email is null or students.email=excluded.email);
    if not found then raise unique_violation using message='Check the register number and email'; end if;
  end loop;
  return jsonb_array_length(learners);
end $$;

-- A single submit operation enforces the opening window, identity, marking and retry rules.
create function private.cs_submit(lesson uuid, answer text, previous_attempts integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  sid uuid:=private.current_clearspeak_student_id(); wid uuid:=private.cs_student();
  local_now timestamp:=now() at time zone 'Asia/Kolkata'; entry public.schedule_entries%rowtype;
  marks int; attempt int; limit_count int; key int[]; choices int[];
begin
  if auth.uid() is null or sid is null or wid is null then raise insufficient_privilege; end if;
  select e.* into entry from public.schedule_entries e join public.course_settings c using(workspace_id)
    where e.id=lesson and e.workspace_id=wid and c.course_started and e.published
      and e.lesson_date=local_now::date and e.lesson_time<=local_now::time for share of e,c;
  if not found then raise insufficient_privilege using message='Lesson is closed'; end if;
  if answer is null or length(trim(answer)) not between 1 and 5000 then raise sqlstate '22023'; end if;
  limit_count:=case when entry.assessment='beginner' then 3 else 1 end;
  if entry.assessment is not null then
    if answer !~ '^[012](,[012]){9}$' then raise sqlstate '22023'; end if;
    choices:=string_to_array(answer,',')::int[];
    key:=case entry.assessment
      when 'beginner' then array[1,2,0,1,1,0,2,1,0,0]
      when 'medium1' then array[1,0,1,0,0,0,0,0,0,1]
      when 'medium2' then array[0,0,0,0,0,0,0,0,0,0] end;
    select count(*) into marks from generate_series(1,10) i where choices[i]=key[i];
  end if;
  if previous_attempts=0 then
    insert into public.student_task_submissions(workspace_id,student_id,schedule_entry_id,class_name,completion_date,response,score)
      values(wid,sid,lesson,entry.class_name,local_now::date,answer,marks) returning attempt_count into attempt;
  elsif previous_attempts between 1 and limit_count-1 then
    update public.student_task_submissions set attempt_count=attempt_count+1,response=answer,score=marks,completed_at=now()
      where student_id=sid and schedule_entry_id=lesson and workspace_id=wid and attempt_count=previous_attempts
      returning attempt_count into attempt;
  end if;
  if attempt is null then raise unique_violation using message='Already submitted'; end if;
  return jsonb_build_object('completed',true,'score',marks,'attempts',attempt);
end $$;
create function public.submit_lesson(lesson uuid,answer text,previous_attempts integer) returns jsonb
language sql security invoker set search_path='' as $$select private.cs_submit(lesson,answer,previous_attempts)$$;
revoke all on function private.cs_create_college(text,text,text),public.create_college(text,text,text),public.publish_course(boolean),public.import_learners(jsonb),private.cs_submit(uuid,text,integer),public.submit_lesson(uuid,text,integer) from public,anon;
grant execute on function private.cs_create_college(text,text,text),public.create_college(text,text,text),public.publish_course(boolean),public.import_learners(jsonb),private.cs_submit(uuid,text,integer),public.submit_lesson(uuid,text,integer) to authenticated;
