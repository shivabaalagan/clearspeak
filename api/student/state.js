import { json, methodNotAllowed, studentContext, supabaseRest, todayInIndia, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  const auth = await studentContext(req, res);
  if (!auth) return;
  try {
    const date = todayInIndia();
    const [settingsRows] = await supabaseRest('course_settings', {
      query: { select: 'class_name,syllabus_code,accent,level,course_started', id: 'eq.1', limit: '1' },
      token: auth.accessToken
    });
    if (!settingsRows?.course_started) {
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
        class_name: `eq.${settingsRows.class_name}`,
        syllabus_code: `eq.${settingsRows.syllabus_code}`,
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
      accent: settingsRows.accent,
      level: settingsRows.level,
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
