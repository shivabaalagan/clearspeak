import { existsSync, readFileSync } from 'node:fs';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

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
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('Expected JSON.'), { status: 415 });
  if (req.body && typeof req.body === 'object') {
    if (Buffer.byteLength(JSON.stringify(req.body)) > 256 * 1024) throw Object.assign(new Error('Body too large.'), {status:413});
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 256 * 1024) throw Object.assign(new Error('Body too large.'), {status:413});
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) || {}; }
  catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}

export async function supabaseAuth(endpoint, { method = 'GET', body, token, query = {} } = {}) {
  const { url, publicKey } = config();
  const target = new URL(`${url}/auth/v1/${endpoint}`);
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, value);
  const headers = { apikey: publicKey, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(target, { method, headers, signal: AbortSignal.timeout(12000), body: body === undefined ? undefined : JSON.stringify(body) });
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
  const target = new URL(`${url}/rest/v1/${table.split('/').map(encodeURIComponent).join('/')}`);
  for (const [key, value] of Object.entries(query)) target.searchParams.set(key, String(value));
  const headers = { apikey: publicKey, Authorization: `Bearer ${token || publicKey}`, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const response = await fetch(target, { method, headers, signal: AbortSignal.timeout(12000), body: body === undefined ? undefined : JSON.stringify(body) });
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

function accessTokenExpiry(accessToken) {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'));
    return Number(payload.exp) || 0;
  } catch { return 0; }
}

function tokenDigest(token) {
  return createHash('sha256').update(token).digest('base64url');
}

function signedSessionValue(session) {
  const secret = process.env.CLEAR_SPEAK_SESSION_SECRET;
  const access = session?.access_token;
  const refresh = session?.refresh_token;
  const email = String(session?.user?.email || '').trim().toLowerCase();
  const sub = String(session?.user?.id || '');
  if (!secret || !access || !refresh || !email || !sub) return '';
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = Number(session.expires_at) || (now + (Number(session.expires_in) || 3600));
  const payload = {
    v: 1,
    sub,
    email,
    exp: expiresAt,
    refreshExp: now + 30 * 24 * 60 * 60,
    accessHash: tokenDigest(access),
    refreshHash: tokenDigest(refresh)
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verifiedSession(req, access, refresh) {
  const secret = process.env.CLEAR_SPEAK_SESSION_SECRET;
  const value = readCookie(req, 'cs_verified');
  if (!secret || !value || !access || !refresh) return null;
  const [encoded, signature, extra] = value.split('.');
  if (!encoded || !signature || extra !== undefined) return null;
  try {
    const expected = createHmac('sha256', secret).update(encoded).digest();
    const actual = Buffer.from(signature, 'base64url');
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (claims.v !== 1 || !claims.sub || !claims.email || Number(claims.refreshExp) <= now) return null;
    if (claims.accessHash !== tokenDigest(access) || claims.refreshHash !== tokenDigest(refresh)) return null;
    return claims;
  } catch { return null; }
}

function retryAfterSeconds(error) {
  const seconds = Number(error?.retryAfter);
  return Number.isFinite(seconds) && seconds > 0 ? String(Math.min(60, Math.ceil(seconds))) : '2';
}

function replyRateLimited(res, error) {
  res.setHeader('Retry-After', retryAfterSeconds(error));
  json(res, 429, { error: 'The service is busy handling requests. Please wait briefly; your session has not been cleared.' });
}

function writeSessionCookies(res, session) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  const accessAge = Math.max(60, Number(session.expires_in) || 3600);
  const cookies = [
    `cs_access=${encodeURIComponent(session.access_token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${accessAge}${secure}`,
    `cs_refresh=${encodeURIComponent(session.refresh_token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=2592000${secure}`
  ];
  const signed = signedSessionValue(session);
  cookies.push(signed
    ? `cs_verified=${encodeURIComponent(signed)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${accessAge}${secure}`
    : `cs_verified=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
  res.setHeader('Set-Cookie', cookies);
}

export function clearSessionCookies(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', [
    `cs_access=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
    `cs_refresh=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
    `cs_verified=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`
  ]);
}

export async function authContext(req, res, { optional = false } = {}) {
  try {
    let access = readCookie(req, 'cs_access');
    let refresh = readCookie(req, 'cs_refresh');
    if (!access && !refresh) {
      if (optional) return null;
      json(res, 401, { error: 'Sign in to continue.' });
      return null;
    }
    const cached = verifiedSession(req, access, refresh);
    const now = Math.floor(Date.now() / 1000);
    if (cached && Number(cached.exp) > now + 60) {
      return { user: { id: cached.sub, email: cached.email }, accessToken: access };
    }
    if (cached && refresh) {
      try {
        const renewed = await supabaseAuth('token', { method: 'POST', query: { grant_type: 'refresh_token' }, body: { refresh_token: refresh } });
        const renewedEmail = String(renewed.user?.email || '').trim().toLowerCase();
        if (renewed.access_token && renewed.refresh_token && renewed.user?.id === cached.sub && renewedEmail === cached.email) {
          writeSessionCookies(res, renewed);
          return { user: { id: cached.sub, email: cached.email }, accessToken: renewed.access_token };
        }
        clearSessionCookies(res);
        if (!optional) json(res, 401, { error: 'Your session has expired. Please sign in again.' });
        return null;
      } catch (error) {
        if (error.status === 429) {
          replyRateLimited(res, error);
          return null;
        }
        if (!error.status || error.status >= 500) {
          json(res, 503, { error: 'The authentication service is temporarily unavailable. Please try again.' });
          return null;
        }
        clearSessionCookies(res);
        if (!optional) json(res, 401, { error: 'Your session has expired. Please sign in again.' });
        return null;
      }
    }
    let user = null;
    let refreshedSession = false;
    if (access) {
      try { user = await supabaseAuth('user', { token: access }); } catch (error) {
        if (error.status === 429) {
          replyRateLimited(res, error);
          return null;
        }
        if (!error.status || error.status >= 500) throw error;
        user = null;
      }
    }
    if (!user && refresh) {
      try {
        const renewed = await supabaseAuth('token', { method: 'POST', query: { grant_type: 'refresh_token' }, body: { refresh_token: refresh } });
        if (renewed.access_token && renewed.refresh_token) {
          access = renewed.access_token;
          refresh = renewed.refresh_token;
          user = renewed.user;
          writeSessionCookies(res, renewed);
          refreshedSession = true;
        }
      } catch (error) {
        if (error.status === 429) {
          replyRateLimited(res, error);
          return null;
        }
        if (!error.status || error.status >= 500) throw error;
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
    const expiresAt = accessTokenExpiry(access);
    if (!refreshedSession && expiresAt > now && refresh) {
      const signed = signedSessionValue({ access_token: access, refresh_token: refresh, expires_at: expiresAt, user });
      if (signed) {
        const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
        res.setHeader('Set-Cookie', `cs_verified=${encodeURIComponent(signed)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.max(60, expiresAt - now)}${secure}`);
      }
    }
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
    const allowlist = await supabaseRest('admin_allowlist', { query: { select: 'email,workspace_id,can_provision', email: `eq.${auth.user.email}`, limit: '1' }, token: auth.accessToken });
    if (!allowlist?.length) {
      if (optional) return null;
      json(res, 403, { error: 'This account is not an authorized administrator.' });
      return null;
    }
    return { ...auth, workspace: allowlist[0].workspace_id, canProvision: allowlist[0].can_provision };
  } catch (error) {
    if (error.status === 429) {
      replyRateLimited(res, error);
      return null;
    }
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
      query: { select: 'id,workspace_id,register_number,full_name,email', email: `eq.${auth.user.email}`, active: 'eq.true', limit: '1' },
      token: auth.accessToken
    });
    if (!students?.length) {
      if (optional) return null;
      json(res, 403, { error: 'This email is not linked to an active student roster entry.' });
      return null;
    }
    return { ...auth, student: students[0] };
  } catch (error) {
    if (error.status === 429) {
      replyRateLimited(res, error);
      return null;
    }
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
  console.error(message, error.status || error.name);
  const status = error.status >= 400 && error.status < 500 ? error.status : 500;
  if (status === 429) {
    res.setHeader('Retry-After', retryAfterSeconds(error));
    return json(res, status, { error: 'The service is busy handling requests. Please wait briefly and try again.' });
  }
  json(res, status, { error: status === 413 ? 'Request too large.' : message });
}
