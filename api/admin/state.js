import { adminContext, json, methodNotAllowed, supabaseRest, todayInIndia, reportError } from '../../lib/runtime.js';

function lesson(row) {
  return { id: row.id, date: row.lesson_date, time: String(row.lesson_time).slice(0, 5), unit: row.unit, title: row.title };
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  const admin = await adminContext(req, res);
  if (!admin) return;
  try {
    const [settingsRows] = await supabaseRest('course_settings', { query: { select: '*', id: 'eq.1', limit: '1' }, token: admin.accessToken });
    if (!settingsRows) return json(res, 503, { error: 'The course settings have not been initialized.' });
    const query = { select: 'id,lesson_date,lesson_time,unit,title,published', class_name: `eq.${settingsRows.class_name}`, syllabus_code: `eq.${settingsRows.syllabus_code}`, order: 'lesson_date.asc,lesson_time.asc' };
    const [rows, students] = await Promise.all([
      supabaseRest('schedule_entries', { query, token: admin.accessToken }),
      supabaseRest('students', { query: { select: 'id,register_number,full_name,email', active: 'eq.true', order: 'register_number.asc' }, token: admin.accessToken })
    ]);
    const date = todayInIndia();
    const records = await supabaseRest('attendance_entries', { query: { select: 'student_id,status', class_name: `eq.${settingsRows.class_name}`, attendance_date: `eq.${date}` }, token: admin.accessToken });
    const statusByStudent = new Map(records.map(row => [row.student_id, row.status]));
    const attendance = Object.fromEntries(students.map(student => [student.register_number, statusByStudent.get(student.id) || 'Not marked']));
    const roster = students.map(student => ({ id: student.id, registerNumber: student.register_number, name: student.full_name, email: student.email || '' }));
    return json(res, 200, {
      email: admin.user.email,
      settings: { className: settingsRows.class_name, syllabus: settingsRows.syllabus_code, accent: settingsRows.accent, level: settingsRows.level, courseStarted: settingsRows.course_started, startDate: settingsRows.start_date || '', classTime: String(settingsRows.class_time || '09:00').slice(0, 5) },
      sessions: rows.map(row => ({ ...lesson(row), published: row.published })), roster, attendance, attendanceDate: date
    });
  } catch (error) {
    return reportError(res, error, 'Administrator course data could not be loaded.');
  }
}
