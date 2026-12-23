import {adminContext,isValidDate,json,methodNotAllowed,supabaseRest,todayInIndia,reportError} from '../../lib/runtime.js';

export default async function handler(req,res) {
  if (req.method !== 'GET') return methodNotAllowed(res,['GET']);
  const admin = await adminContext(req,res);
  if (!admin) return;
  const today = todayInIndia();
  const date = new URL(req.url,'http://localhost').searchParams.get('date') || today;
  if (!isValidDate(date) || date>today) return json(res,400,{error:'Choose today or a past date.'});
  const read = (table,query)=>supabaseRest(table,{token:admin.accessToken,query:{...query,workspace_id:'eq.'+admin.workspace}});
  try {
    const [[course],rows,students,records,submissions] = await Promise.all([
      read('course_settings',{select:'college_name,class_name,syllabus_code,accent,level,course_started'}),
      read('schedule_entries',{select:'id,lesson_date,lesson_time,unit,title,published,assessment',order:'lesson_date.asc,lesson_time.asc'}),
      read('students',{select:'id,register_number,full_name,email',active:'eq.true',order:'register_number.asc'}),
      read('attendance_entries',{select:'student_id,status',attendance_date:'eq.'+date}),
      read('student_task_submissions',{select:'student_id,schedule_entry_id,response,completed_at,score,attempt_count',completion_date:'eq.'+date,order:'completed_at.desc'})
    ]);
    if (!course) return json(res,403,{error:'Your college workspace is unavailable.'});
    const status = new Map(records.map(row=>[row.student_id,row.status]));
    return json(res,200,{
      previewKey:{"beginner":[1,2,0,1,1,0,2,1,0,0],"medium1":[1,0,1,0,0,0,0,0,0,1],"medium2":[0,0,0,0,0,0,0,0,0,0]},
      canProvision:admin.canProvision,today,attendanceDate:date,
      settings:{college:course.college_name,className:course.class_name,syllabus:course.syllabus_code,accent:course.accent,
        level:course.level,courseStarted:course.course_started,startDate:today,classTime:'09:00'},
      sessions:rows.map(row=>({id:row.id,date:row.lesson_date,time:row.lesson_time.slice(0,5),unit:row.unit,title:row.title,published:row.published,assessment:row.assessment})),
      roster:students.map(s=>({id:s.id,registerNumber:s.register_number,name:s.full_name,email:s.email||''})),
      attendance:Object.fromEntries(students.map(s=>[s.register_number,status.get(s.id)||'Not marked'])),
      submissions:submissions.map(r=>({studentId:r.student_id,lessonId:r.schedule_entry_id,response:r.score===null?r.response:'',score:r.score,attempts:r.attempt_count,completedAt:r.completed_at}))
    });
  } catch(error) { return reportError(res,error,'College records could not be loaded.'); }
}
