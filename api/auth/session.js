import { authContext, clearSessionCookies, json, methodNotAllowed, reportError, supabaseRest } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  const auth = await authContext(req, res, { optional: true });
  if (!auth) {
    if (res.writableEnded) return;
    return json(res, 200, { authenticated: false, role: null, email: null });
  }
  try {
    const [admins, students] = await Promise.all([
      supabaseRest('admin_allowlist', { query: { select: 'email', email: `eq.${auth.user.email}`, limit: '1' }, token: auth.accessToken }),
      supabaseRest('students', { query: { select: 'register_number,full_name', email: `eq.${auth.user.email}`, active: 'eq.true', limit: '1' }, token: auth.accessToken })
    ]);
    if (admins?.length) return json(res, 200, { authenticated: true, role: 'admin', email: auth.user.email });
    if (students?.length) return json(res, 200, {
      authenticated: true,
      role: 'student',
      email: auth.user.email,
      student: { registerNumber: students[0].register_number, name: students[0].full_name }
    });
    clearSessionCookies(res);
    return json(res, 200, { authenticated: false, role: null, email: null });
  } catch (error) {
    if (error.status === 429) return reportError(res, error, 'Your account role could not be checked.');
    console.error('Session role lookup failed:', error.message);
    return json(res, 503, { error: 'Your account role could not be checked.' });
  }
}
