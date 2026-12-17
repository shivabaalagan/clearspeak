import { config, json, methodNotAllowed, readJson, supabaseAuth, reportError } from '../../lib/runtime.js';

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
  try {
    config();
    const body = await readJson(req);
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: 'Enter a valid email address.' });
    await supabaseAuth('recover', {
      method: 'POST',
      query: { redirect_to: recoveryRedirect(req) },
      body: { email }
    });
    return json(res, 200, { requested: true });
  } catch (error) {
    if (error.status === 429) return json(res, 429, { error: 'Too many requests. Wait a few minutes before trying again.' });
    if (error.status === 400 || error.status === 422) return json(res, 400, { error: 'Password recovery could not be started. Check that the app URL is allowed in Supabase Auth settings.' });
    return reportError(res, error, 'Password recovery could not be started.');
  }
}

