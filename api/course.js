import { json, methodNotAllowed, supabaseRest, reportError } from '../lib/runtime.js';

function lesson(row) {
  return { id: row.id, date: row.lesson_date, time: String(row.lesson_time).slice(0, 5), unit: row.unit, title: row.title };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  try {
    const [settingsRows] = await supabaseRest('course_settings', { query: { select: 'class_name,syllabus_code,accent,level,course_started,start_date,class_time', id: 'eq.1', limit: '1' } });
    const settings = settingsRows || { class_name: 'CSE-D', syllabus_code: '23ENP101', accent: 'en-GB', level: 'Beginner', course_started: false };
    let sessions = [];
    if (settings.course_started) {
      const rows = await supabaseRest('schedule_entries', { query: { select: 'id,lesson_date,lesson_time,unit,title', published: 'eq.true', class_name: `eq.${settings.class_name}`, syllabus_code: `eq.${settings.syllabus_code}`, order: 'lesson_date.asc,lesson_time.asc' } });
      sessions = rows.map(lesson);
    }
    res.setHeader('Cache-Control', 'no-store');
    return json(res, 200, { className: settings.class_name, syllabus: settings.syllabus_code, accent: settings.accent, level: settings.level, courseStarted: settings.course_started, startDate: settings.start_date || '', classTime: String(settings.class_time || '09:00').slice(0, 5), sessions });
  } catch (error) {
    return reportError(res, error, 'The published course could not be loaded.');
  }
}
