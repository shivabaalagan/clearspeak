import { adminContext, json, methodNotAllowed, readJson, supabaseRest, reportError } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'PATCH') return methodNotAllowed(res, ['PATCH']);
  const admin = await adminContext(req, res);
  if (!admin) return;
  try {
    const body = await readJson(req);
    const registerNumber = String(body.registerNumber || '').trim().toUpperCase();
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^713526CS\d{3}$/.test(registerNumber)) return json(res, 400, { error: 'Choose a valid CSE-D register number.' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(res, 400, { error: 'Enter a valid student email address.' });
    const rows = await supabaseRest('students', {
      method: 'PATCH',
      query: { register_number: `eq.${registerNumber}`, active: 'eq.true' },
      body: { email: email || null },
      prefer: 'return=representation',
      token: admin.accessToken
    });
    if (!rows?.length) return json(res, 404, { error: 'That active student was not found in the roster.' });
    return json(res, 200, { registerNumber, email: rows[0].email || '' });
  } catch (error) {
    if (error.status === 409) return json(res, 409, { error: 'That email is already linked to another student.' });
    return reportError(res, error, 'Student email could not be saved.');
  }
}
