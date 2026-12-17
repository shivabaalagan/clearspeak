import { config, json, methodNotAllowed, readJson, setSession, supabaseAuth, supabaseRest, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    config();
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) return json(res, 400, { error: 'Enter your administrator email and password.' });
    const session = await supabaseAuth('token', { method: 'POST', query: { grant_type: 'password' }, body: { email, password } });
    if (!session.access_token || !session.refresh_token) return json(res, 401, { error: 'Sign-in did not return a valid session.' });
    const allowed = await supabaseRest('admin_allowlist', { query: { select: 'email', email: `eq.${email}`, limit: '1' }, token: session.access_token });
    if (!allowed?.length) {
      try { await supabaseAuth('logout', { method: 'POST', token: session.access_token }); } catch { /* Reject the session locally either way. */ }
      return json(res, 403, { error: 'This email is not on the administrator list.' });
    }
    setSession(res, session);
    return json(res, 200, { authenticated: true, email: session.user.email });
  } catch (error) {
    if (error.status === 400 || error.status === 401) return json(res, 401, { error: 'Email or password did not match. If you forgot it, use “Forgot your password?” to reset it.' });
    return reportError(res, error, 'Administrator sign-in failed. Check the Supabase configuration.');
  }
}
