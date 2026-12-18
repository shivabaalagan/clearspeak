import { existsSync, readFileSync } from 'node:fs';

function loadLocalEnv() {
  for (const file of ['.env.local', '.env']) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!match || match[1] in process.env) continue;
      let value = match[2].trim();
      if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
      process.env[match[1]] = value;
    }
  }
}

loadLocalEnv();

export function config() {
  const url = process.env.SUPABASE_URL?.replace(/\/+$/, '');
  const publicKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY;
  if (!url || !publicKey) throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in the environment.');
  return { url, publicKey };
}

export function json(res, status, value) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(value));
}

export function methodNotAllowed(res, allowed) {
  res.setHeader('Allow', allowed.join(', '));
  json(res, 405, { error: `Use ${allowed.join(' or ')} for this endpoint.` });
}

export async function readJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  if (!size) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function supabaseAuth(endpoint, { method = 'GET', body, token, query = {} } = {}) {
  const { url, publicKey } = config();
  const target = new URL(`${url}/auth/v1/${endpoint}`);
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
  const headers = { apikey: publicKey, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(target, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  const data = raw ? JSON.parse(raw) : {};
  if (!response.ok) {
    const error = new Error(data.msg || data.message || data.error_description || data.error || `Supabase Auth returned ${response.status}.`);
    error.status = response.status;
    error.retryAfter = response.headers.get('retry-after');
    throw error;
  }
  return data;
}

export async function supabaseRest(table, { method = 'GET', query = {}, body, prefer, token } = {}) {
  const { url, publicKey } = config();
  const target = new URL(`${url}/rest/v1/${encodeURIComponent(table)}`);
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, String(value));
  const headers = { apikey: publicKey, Authorization: `Bearer ${token || publicKey}`, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(target, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  const data = raw ? JSON.parse(raw) : null;
  if (!response.ok) {
    const error = new Error(data?.message || data?.details || `Supabase database returned ${response.status}.`);
    error.status = response.status;
    error.retryAfter = response.headers.get('retry-after');
    throw error;
  }
  return data;
}

function readCookie(req, name) {
  const entry = String(req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
  if (!entry) return '';
  try { return decodeURIComponent(entry.slice(name.length + 1)); } catch { return ''; }
}

function retryAfterSeconds(error) {
  const seconds = Number(error?.retryAfter);
  return Number.isFinite(seconds) && seconds > 0 ? String(Math.min(60, Math.ceil(seconds))) : '2';
}

function replyRateLimited(res, error) {
  res.setHeader('Retry-After', retryAfterSeconds(error));
  json(res, 429, { error: 'The service is busy handling sign-ins. Please wait briefly; your session has not been cleared.' });
}

function writeSessionCookies(res, session) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  const accessAge = Math.max(60, Number(session.expires_in) || 3600);
  res.setHeader('Set-Cookie', [
    `cs_access=${encodeURIComponent(session.access_token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${accessAge}${secure}`,
    `cs_refresh=${encodeURIComponent(session.refresh_token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`
  ]);
}

export function clearSessionCookies(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    `cs_access=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
    `cs_refresh=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
  ]);
}

export async function authContext(req, res, { optional = false } = {}) {
  try {
    let access = readCookie(req, 'cs_access');
    const refresh = readCookie(req, 'cs_refresh');
    if (!access && !refresh) {
      if (optional) return null;
      json(res, 401, { error: 'Sign in to continue.' });
      return null;
    }
    let user = null;
    if (access) {
      try { user = await supabaseAuth('user', { token: access }); } catch (error) {
        if (error.status === 429) {
          replyRateLimited(res, error);
          return null;
        }
        user = null;
      }
    }
    if (!user && refresh) {
      try {
        const renewed = await supabaseAuth('token', { method: 'POST', query: { grant_type: 'refresh_token' }, body: { refresh_token: refresh } });
        if (renewed.access_token && renewed.refresh_token) {
          access = renewed.access_token;
          user = renewed.user;
          writeSessionCookies(res, renewed);
        }
      } catch (error) {
        if (error.status === 429) {
          replyRateLimited(res, error);
          return null;
        }
        user = null;
      }
    }
    if (!user?.email) {
      clearSessionCookies(res);
      if (optional) return null;
      json(res, 401, { error: 'Your session has expired. Please sign in again.' });
      return null;
    }
    const email = user.email.trim().toLowerCase();
    return { user: { ...user, email }, accessToken: access };
  } catch (error) {
    console.error('Session validation failed:', error.message);
    json(res, 503, { error: 'The Supabase service is not configured or is temporarily unavailable.' });
    return null;
  }
}

export async function adminContext(req, res, { optional = false } = {}) {
  const auth = await authContext(req, res, { optional });
  if (!auth) return null;
  try {
    const allowlist = await supabaseRest('admin_allowlist', { query: { select: 'email', email: `eq.${auth.user.email}`, limit: '1' }, token: auth.accessToken });
    if (!allowlist?.length) {
      if (optional) return null;
      json(res, 403, { error: 'This account is not an authorized administrator.' });
      return null;
    }
    return auth;
  } catch (error) {
    console.error('Admin authorization failed:', error.message);
    json(res, 503, { error: 'Administrator access could not be verified.' });
    return null;
  }
}

export async function studentContext(req, res, { optional = false } = {}) {
  const auth = await authContext(req, res, { optional });
  if (!auth) return null;
  try {
    const students = await supabaseRest('students', {
      query: { select: 'id,register_number,full_name,email', email: `eq.${auth.user.email}`, active: 'eq.true', limit: '1' },
      token: auth.accessToken
    });
    if (!students?.length) {
      if (optional) return null;
      json(res, 403, { error: 'This email is not linked to an active student roster entry.' });
      return null;
    }
    return { ...auth, student: students[0] };
  } catch (error) {
    console.error('Student authorization failed:', error.message);
    json(res, 503, { error: 'Student access could not be verified.' });
    return null;
  }
}

export function setSession(res, session) {
  if (session?.access_token && session?.refresh_token) writeSessionCookies(res, session);
}

export function isValidDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function todayInIndia() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = Object.fromEntries(parts.map(item => [item.type, item.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

export function reportError(res, error, message = 'The request could not be completed.') {
  console.error(message, error.message);
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 429) {
    res.setHeader('Retry-After', retryAfterSeconds(error));
    return json(res, status, { error: 'The service is busy handling requests. Please wait briefly and try again.' });
  }
  json(res, status, { error: status === 500 ? message : (error.message || message) });
}
