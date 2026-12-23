import { clearSessionCookies, json, methodNotAllowed, supabaseAuth } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  const token = String(req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('cs_access='))?.slice('cs_access='.length);
  if (token) {
    try { await supabaseAuth('logout', { method: 'POST', query:{scope:'local'}, token: decodeURIComponent(token) }); } catch { /* Expired sessions can still be cleared locally. */ }
  }
  clearSessionCookies(res);
  return json(res, 200, { signedOut: true });
}
