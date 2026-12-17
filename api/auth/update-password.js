import { json, methodNotAllowed, readJson, supabaseAuth, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  try {
    const body = await readJson(req);
    const accessToken = String(body.accessToken || '').trim();
    const password = String(body.password || '');
    if (!accessToken) return json(res, 400, { error: 'The recovery link is missing or expired. Request a new one.' });
    if (password.length < 8 || password.length > 128) return json(res, 400, { error: 'Choose a password between 8 and 128 characters.' });
    await supabaseAuth('user', { method: 'PUT', token: accessToken, body: { password } });
    return json(res, 200, { updated: true });
  } catch (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) return json(res, 400, { error: 'The recovery link is invalid or expired. Request a new one.' });
    return reportError(res, error, 'The password could not be updated.');
  }
}

