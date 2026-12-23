import {json,methodNotAllowed,readJson,studentContext,supabaseRest,todayInIndia,reportError} from '../lib/runtime.js';

export default async function handler(req,res) {
  if (!['GET','POST'].includes(req.method)) return methodNotAllowed(res,['GET','POST']);
  const auth = await studentContext(req,res);
  if (!auth) return;
  const token = auth.accessToken;
  const student = auth.student;
  const today = todayInIndia();
  try {
    if (req.method === 'POST') {
      const {taskId,response,previousAttempts=0} = await readJson(req);
      if (!/^[0-9a-f-]{36}$/i.test(taskId) || typeof response !== 'string' || !response.trim() || response.length>5000 ||
          !Number.isInteger(previousAttempts) || previousAttempts<0 || previousAttempts>2)
        return json(res,400,{error:'Check your answer and try again.'});
      const result = await supabaseRest('rpc/submit_lesson',{method:'POST',token,body:{lesson:taskId,answer:response.trim(),previous_attempts:previousAttempts}});
      return json(res,201,result);
    }
    // Supabase checks the workspace, release time and active course on each read.
    const query = {workspace_id:'eq.'+student.workspace_id};
    const mine = {...query,student_id:'eq.'+student.id};
    const [[settings],lessons,work,attendance] = await Promise.all([
      supabaseRest('course_settings',{token,query:{...query,select:'college_name,class_name,syllabus_code,accent,level,course_started',limit:'1'}}),
      supabaseRest('schedule_entries',{token,query:{...query,select:'id,lesson_date,lesson_time,unit,title,material,prompt,assessment',lesson_date:'eq.'+today,published:'eq.true',order:'lesson_time.asc'}}),
      supabaseRest('student_task_submissions',{token,query:{...mine,select:'schedule_entry_id,response,completed_at,score,attempt_count',completion_date:'eq.'+today}}),
      supabaseRest('attendance_entries',{token,query:{...mine,select:'status',attendance_date:'eq.'+today}})
    ]);
    if (!settings) return json(res,403,{error:'Contact your college administrator to restore access.'});
    const completed = new Map(work.map(row=>[row.schedule_entry_id,row]));
    return json(res,200,{
      student:{registerNumber:student.register_number,name:student.full_name},today,
      college:settings.college_name,className:settings.class_name,syllabus:settings.syllabus_code,
      accent:settings.accent,level:settings.level,courseStarted:settings.course_started,attendance:attendance[0]?.status || 'Not marked',
      tasks:settings.course_started ? lessons.map(row=>{
        const submission = completed.get(row.id);
        return {id:row.id,date:today,time:row.lesson_time.slice(0,5),unit:row.unit,title:row.title,
          material:row.material,prompt:row.prompt,assessment:row.assessment,completed:Boolean(submission),
          response:row.assessment?'':submission?.response || '',completedAt:submission?.completed_at,
          attempts:submission?.attempt_count || 0,score:submission?.score ?? null};
      }):[]
    });
  } catch(error) {
    if (error.status===409) return json(res,409,{error:'This attempt is already saved. Refresh to see your result.'});
    if (error.status===403) return json(res,403,{error:'This task is closed. Refresh your assignments.'});
    return reportError(res,error,'Could not access today’s tasks. Please retry.');
  }
}
