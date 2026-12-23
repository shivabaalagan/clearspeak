import {isCompromised} from '../../lib/passwords.js';
import { config, json, methodNotAllowed, readJson, setSession, supabaseAuth, supabaseRest, reportError } from '../../lib/runtime.js';

function recoveryRedirect(req) {
  const requestHost = String(req.headers.host || '').split(':')[0].toLowerCase();
  const localHost = requestHost === 'localhost' || requestHost === '127.0.0.1';
  const appUrl = process.env.APP_URL || (localHost ? `http://${requestHost}:${process.env.PORT || 3000}` : 'https://clearspeak-phi.vercel.app');
  const base = new URL(appUrl);
  if (!['http:', 'https:'].includes(base.protocol)) throw new Error('APP_URL must use HTTP or HTTPS.');
  return new URL('/?auth=recovery', base).toString();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  let action = 'login';
  try {
    const body = await readJson(req);
    action = String(body.action || 'login');
    config();

    if (action === 'recover') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: 'Enter a valid email address.' });
      await supabaseAuth('recover', { method: 'POST', query: { redirect_to: recoveryRedirect(req) }, body: { email } });
      return json(res, 200, { requested: true });
    }

    if (action === 'update-password') {
      const accessToken = String(body.accessToken || '').trim();
      const password = String(body.password || '');
      if (!accessToken) return json(res, 400, { error: 'The recovery link is missing or expired. Request a new one.' });
      if (password.length < 12 || password.length > 128) return json(res, 400, { error: 'Choose a password between 12 and 128 characters.' });
      await supabaseAuth('user',{token:accessToken});
      try {
        if (await isCompromised(password)) return json(res,400,{error:'This password appears in a known data breach. Choose another password.'});
      } catch { return json(res,503,{error:'Password screening is temporarily unavailable. Try again in a moment.'}); }
      await supabaseAuth('user', { method: 'PUT', token: accessToken, body: { password } });
      await supabaseAuth('logout',{method:'POST',token:accessToken}).catch(()=>{});
      return json(res, 200, { updated: true });
    }

    if (action !== 'login') return json(res, 400, { error: 'Unknown administrator authentication action.' });
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) return json(res, 400, { error: 'Enter your administrator email and password.' });
    const session = await supabaseAuth('token', { method: 'POST', query: { grant_type: 'password' }, body: { email, password } });
    if (!session.access_token || !session.refresh_token) return json(res, 401, { error: 'Sign-in did not return a valid session.' });
    const allowed = await supabaseRest('admin_allowlist', { query: { select: 'email', email: `eq.${email}`, limit: '1' }, token: session.access_token });
    if (!allowed?.length) {
      try { await supabaseAuth('logout', { method: 'POST', query:{scope:'local'}, token: session.access_token }); } catch { /* Reject the session locally either way. */ }
      return json(res, 403, { error: 'This email is not on the administrator list.' });
    }
    setSession(res, session);
    return json(res, 200, { authenticated: true, email: session.user.email });
  } catch (error) {
    if (action === 'recover') {
      if (error.status === 429) {
        const wait = Number(error.retryAfter);
        res.setHeader('Retry-After', Number.isFinite(wait) && wait > 0 ? String(Math.min(60, Math.ceil(wait))) : '2');
        return json(res, 429, { error: 'Too many requests. Wait a few minutes before trying again.' });
      }
      if (error.status === 400 || error.status === 422) return json(res, 400, { error: 'Contact your college administrator to recover access.' });
      return reportError(res, error, 'Password recovery could not be started.');
    }
    if (action === 'update-password') {
      if (error.status === 401 || error.status === 403) return json(res, 400, { error: 'The recovery link is invalid or expired. Request a new one.' });
      if (error.status === 400 || error.status === 422) return json(res, 400, { error: error.message || 'Choose a stronger password and try again.' });
      return reportError(res, error, 'The password could not be updated.');
    }
    if (error.status === 400 || error.status === 401) return json(res, 401, { error: 'Email or password did not match. If you forgot it, use “Forgot your password?” to reset it.' });
    return reportError(res, error, 'Administrator sign-in failed. Check the Supabase configuration.');
  }
}

