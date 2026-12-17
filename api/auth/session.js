import { adminContext, json, methodNotAllowed } from '../../lib/runtime.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  const admin = await adminContext(req, res, { optional: true });
  return json(res, 200, { authenticated: Boolean(admin), email: admin?.user.email || null });
}
