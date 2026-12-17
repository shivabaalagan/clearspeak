import { json, methodNotAllowed, readJson, studentContext, supabaseRest, todayInIndia, reportError } from '../lib/runtime.js';

async function getTodayTasks(req, res) {
  const auth = await studentContext(req, res);
  if (!auth) return;
  try {
    const date = todayInIndia();
    const [settings] = await supabaseRest('course_settings', {
      query: { select: 'class_name,syllabus_code,accent,level,course_started', id: 'eq.1', limit: '1' },
      token: auth.accessToken
    });
    if (!settings?.course_started) {
      return json(res, 200, {
        student: { registerNumber: auth.student.register_number, name: auth.student.full_name },
        courseStarted: false,
        today: date,
        tasks: []
      });
    }
    const rows = await supabaseRest('schedule_entries', {
      query: {
        select: 'id,lesson_date,lesson_time,unit,title',
        class_name: `eq.${settings.class_name}`,
        syllabus_code: `eq.${settings.syllabus_code}`,
        lesson_date: `eq.${date}`,
        published: 'eq.true',
        order: 'lesson_time.asc'
      },
      token: auth.accessToken
    });
    const completions = await supabaseRest('student_task_submissions', {
      query: {
        select: 'schedule_entry_id,response,completed_at',
        student_id: `eq.${auth.student.id}`,
        completion_date: `eq.${date}`
      },
      token: auth.accessToken
    });
    const completedByTask = new Map(completions.map(item => [item.schedule_entry_id, item]));
    return json(res, 200, {
      student: { registerNumber: auth.student.register_number, name: auth.student.full_name },
      courseStarted: true,
      today: date,
      accent: settings.accent,
      level: settings.level,
      tasks: rows.map(row => {
        const completion = completedByTask.get(row.id);
        return {
          id: row.id,
          date: row.lesson_date,
          time: String(row.lesson_time).slice(0, 5),
          unit: row.unit,
          title: row.title,
          completed: Boolean(completion),
          response: completion?.response || '',
          completedAt: completion?.completed_at || null
        };
      })
    });
  } catch (error) {
    return reportError(res, error, 'Today’s student task could not be loaded.');
  }
}

async function completeTodayTask(req, res) {
  const auth = await studentContext(req, res);
  if (!auth) return;
  try {
    const body = await readJson(req);
    const taskId = String(body.taskId || '');
    const response = String(body.response || '').trim();
    const date = todayInIndia();
    if (!/^[0-9a-f-]{36}$/i.test(taskId) || response.length < 1 || response.length > 5000) {
      return json(res, 400, { error: 'Write a short answer before submitting today’s task.' });
    }
    const [settings] = await supabaseRest('course_settings', {
      query: { select: 'class_name,syllabus_code,course_started', id: 'eq.1', limit: '1' },
      token: auth.accessToken
    });
    if (!settings?.course_started) return json(res, 403, { error: 'The course has not been started by an administrator.' });
    const tasks = await supabaseRest('schedule_entries', {
      query: {
        select: 'id',
        id: `eq.${taskId}`,
        class_name: `eq.${settings.class_name}`,
        syllabus_code: `eq.${settings.syllabus_code}`,
        lesson_date: `eq.${date}`,
        published: 'eq.true',
        limit: '1'
      },
      token: auth.accessToken
    });
    if (!tasks?.length) return json(res, 403, { error: 'This task is not assigned for today.' });
    await supabaseRest('student_task_submissions', {
      method: 'POST',
      body: {
        student_id: auth.student.id,
        schedule_entry_id: taskId,
        class_name: settings.class_name,
        completion_date: date,
        response
      },
      prefer: 'return=minimal',
      token: auth.accessToken
    });
    return json(res, 201, { completed: true, date });
  } catch (error) {
    if (error.status === 409) return json(res, 409, { error: 'You have already submitted this task.' });
    return reportError(res, error, 'Your task could not be submitted.');
  }
}

export default async function handler(req, res) {
  if (req.method === 'GET') return getTodayTasks(req, res);
  if (req.method === 'POST') return completeTodayTask(req, res);
  return methodNotAllowed(res, ['GET', 'POST']);
}
