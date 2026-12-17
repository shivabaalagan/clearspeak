import { adminContext, json, methodNotAllowed, supabaseRest, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  const admin = await adminContext(req, res);
  if (!admin) return;
  try {
    const [settings] = await supabaseRest('course_settings', { query: { select: 'class_name,syllabus_code', id: 'eq.1', limit: '1' }, token: admin.accessToken });
    const sessions = await supabaseRest('schedule_entries', { query: { select: 'id', class_name: `eq.${settings.class_name}`, syllabus_code: `eq.${settings.syllabus_code}` }, token: admin.accessToken });
    if (!sessions?.length) return json(res, 400, { error: 'Add at least one lesson before publishing the course.' });
    await supabaseRest('schedule_entries', {
      method: 'PATCH', query: { class_name: `eq.${settings.class_name}`, syllabus_code: `eq.${settings.syllabus_code}`, published: 'eq.false' },
      body: { published: true }, prefer: 'return=minimal', token: admin.accessToken
    });
    await supabaseRest('course_settings', {
      method: 'PATCH', query: { id: 'eq.1' },
      body: { course_started: true, updated_by: admin.user.id, updated_at: new Date().toISOString() }, prefer: 'return=minimal', token: admin.accessToken
    });
    return json(res, 200, { published: true, courseStarted: true });
  } catch (error) {
    return reportError(res, error, 'The course schedule could not be published.');
  }
}
