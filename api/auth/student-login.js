import { config, json, methodNotAllowed, readJson, setSession, supabaseAuth, supabaseRest, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    config();
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) return json(res, 400, { error: 'Enter your student email and password.' });
    const session = await supabaseAuth('token', { method: 'POST', query: { grant_type: 'password' }, body: { email, password } });
    if (!session.access_token || !session.refresh_token) return json(res, 401, { error: 'Sign-in did not return a valid session.' });
    const students = await supabaseRest('students', {
      query: { select: 'register_number,full_name,email', email: `eq.${email}`, active: 'eq.true', limit: '1' },
      token: session.access_token
    });
    if (!students?.length) {
      try { await supabaseAuth('logout', { method: 'POST', query:{scope:'local'}, token: session.access_token }); } catch { /* Do not keep a session for an unlinked account. */ }
      return json(res, 403, { error: 'Ask your administrator to link this email to your student record first.' });
    }
    setSession(res, session);
    return json(res, 200, {
      authenticated: true,
      role: 'student',
      email: session.user.email,
      student: { registerNumber: students[0].register_number, name: students[0].full_name }
    });
  } catch (error) {
    if (error.status === 400 || error.status === 401) return json(res, 401, { error: 'Email or password did not match.' });
    return reportError(res, error, 'Student sign-in failed. Check your account and try again.');
  }
}
