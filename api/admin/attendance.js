import { adminContext, isValidDate, json, methodNotAllowed, readJson, supabaseRest, todayInIndia, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'PUT') return methodNotAllowed(res, ['PUT']);
  const admin = await adminContext(req, res);
  if (!admin) return;
  try {
    const body = await readJson(req);
    const date = body.date || todayInIndia();
    const attendance = body.attendance;
    if (!isValidDate(date) || date > todayInIndia() || !attendance || typeof attendance !== 'object' || Array.isArray(attendance)) return json(res, 400, { error: 'Choose a valid date and attendance statuses.' });
    const [settings] = await supabaseRest('course_settings', { query: { select: 'class_name', workspace_id: `eq.${admin.workspace}`, limit: '1' }, token: admin.accessToken });
    const students = await supabaseRest('students', { query: { select: 'id,register_number', workspace_id: `eq.${admin.workspace}`, active: 'eq.true' }, token: admin.accessToken });
    const byRegisterNumber = new Map(students.map(student => [student.register_number, student.id]));
    const records = [];
    for (const [registerNumber, status] of Object.entries(attendance)) {
      if (!byRegisterNumber.has(registerNumber) || !['Present', 'Absent'].includes(status)) return json(res, 400, { error: 'The roster or a status was invalid. Refresh the attendance list and try again.' });
      records.push({ workspace_id: admin.workspace, student_id: byRegisterNumber.get(registerNumber), class_name: settings.class_name, attendance_date: date, status, marked_by: admin.user.id, updated_at: new Date().toISOString() });
    }
    if (records.length) await supabaseRest('attendance_entries', {
      method: 'POST', query: { on_conflict: 'student_id,class_name,attendance_date' }, body: records,
      prefer: 'resolution=merge-duplicates,return=minimal', token: admin.accessToken
    });
    return json(res, 200, { saved: records.length, date });
  } catch (error) {
    return reportError(res, error, 'Attendance could not be saved.');
  }
}
