import { adminContext, isValidDate, json, methodNotAllowed, readJson, supabaseRest, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (!['POST', 'DELETE'].includes(req.method)) return methodNotAllowed(res, ['POST', 'DELETE']);
  const admin = await adminContext(req, res);
  if (!admin) return;
  try {
    if (req.method === 'DELETE') {
      const id = new URL(req.url, 'http://localhost').searchParams.get('id');
      if (!id) return json(res, 400, { error: 'A lesson ID is required.' });
      const deleted = await supabaseRest('schedule_entries', { method: 'DELETE', query: { id: `eq.${id}` }, prefer: 'return=representation', token: admin.accessToken });
      if (!deleted?.length) return json(res, 404, { error: 'That lesson was not found.' });
      return json(res, 200, { deleted: true });
    }
    const body = await readJson(req);
    const date = String(body.date || '');
    const time = String(body.time || '');
    const unit = String(body.unit || '').trim();
    const title = String(body.title || '').trim();
    if (!isValidDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || !/^[\p{L}\p{N} .,&()'’:/\-]{1,80}$/u.test(unit) || !/^[\p{L}\p{N} .,&()'’:/\-]{1,120}$/u.test(title)) {
      return json(res, 400, { error: 'Choose a topic and enter a valid lesson date and time.' });
    }
    const [settings] = await supabaseRest('course_settings', { query: { select: 'class_name,syllabus_code', id: 'eq.1', limit: '1' }, token: admin.accessToken });
    const duplicate = await supabaseRest('schedule_entries', { query: { select: 'id', class_name: `eq.${settings.class_name}`, lesson_date: `eq.${date}`, lesson_time: `eq.${time}`, limit: '1' }, token: admin.accessToken });
    if (duplicate?.length) return json(res, 409, { error: 'There is already a lesson at that date and time.' });
    const [created] = await supabaseRest('schedule_entries', {
      method: 'POST', prefer: 'return=representation',
      body: { class_name: settings.class_name, syllabus_code: settings.syllabus_code, lesson_date: date, lesson_time: time, unit, title, published: false, created_by: admin.user.id }, token: admin.accessToken
    });
    return json(res, 201, { lesson: { id: created.id, date: created.lesson_date, time: String(created.lesson_time).slice(0, 5), unit: created.unit, title: created.title, published: created.published } });
  } catch (error) {
    return reportError(res, error, 'The lesson schedule could not be changed.');
  }
}
