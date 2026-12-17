import { adminContext, json, methodNotAllowed, readJson, supabaseRest, reportError } from '../../lib/runtime.js';

const classes = new Set(['CSE-D']);

export default async function handler(req, res) {
  if (req.method !== 'PUT') return methodNotAllowed(res, ['PUT']);
  const admin = await adminContext(req, res);
  if (!admin) return;
  try {
    const body = await readJson(req);
    const className = String(body.className || '').trim();
    const syllabus = String(body.syllabus || '');
    const accent = String(body.accent || '');
    const level = String(body.level || '');
    if (!classes.has(className) || syllabus !== '23ENP101' || !['en-GB', 'en-US'].includes(accent) || !['Beginner', 'Medium', 'Advanced'].includes(level)) {
      return json(res, 400, { error: 'Choose a valid class, syllabus, accent, and learning level.' });
    }
    const [settings] = await supabaseRest('course_settings', {
      method: 'PATCH', query: { id: 'eq.1' }, prefer: 'return=representation',
      body: { class_name: className, syllabus_code: syllabus, accent, level, updated_by: admin.user.id, updated_at: new Date().toISOString() }, token: admin.accessToken
    });
    return json(res, 200, { settings: { className: settings.class_name, syllabus: settings.syllabus_code, accent: settings.accent, level: settings.level, courseStarted: settings.course_started, startDate: settings.start_date || '', classTime: String(settings.class_time || '09:00').slice(0, 5) } });
  } catch (error) {
    return reportError(res, error, 'Class settings could not be saved.');
  }
}
