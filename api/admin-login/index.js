// POST /api/admin-login — exchange ADMIN_PASSWORD for a signed 12h session token.
// Rate-limited: max 3 failed attempts per IP per hour (tracked in Supabase).
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa, envStatus } from '../../lib/server/db.js';
import { checkPassword, makeToken } from '../../lib/server/auth.js';
import { clean } from '../../lib/server/inputs.js';

const HOUR = 3600 * 1000;
const MAX_ATTEMPTS = 3;

async function adminLogin(req, res) {
  if (req.method !== 'POST') return bad(res, 405, 'POST only');

  // A missing password variable used to surface as an opaque 500. Say what is wrong instead.
  const env = envStatus();
  if (!env.adminPassword) {
    return bad(res, 500, 'ADMIN_PASSWORD is not configured on the server. Add it in Vercel → Project → Settings → Environment Variables (Production, Preview, Development), then redeploy.');
  }

  const body = readBody(req);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) return bad(res, 400, 'Password is required');

  // ---- rate limit: 3 failed attempts per IP per hour ----
  const ip = clean(String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown', 80);
  let attempts = [];
  let dbOk = true;
  try {
    const since = new Date(Date.now() - HOUR).toISOString();
    const rows = await supa('login_attempts?select=ip,created_at&ip=eq.'
      + encodeURIComponent(ip) + '&created_at=gte.' + encodeURIComponent(since));
    attempts = Array.isArray(rows) ? rows : [];
  } catch {
    // table missing or database down — fail open rather than lock the admin out
    dbOk = false;
  }

  if (dbOk && attempts.length >= MAX_ATTEMPTS) {
    return json(res, 429, {
      error: `Too many failed attempts from your network. Try again in an hour.`,
      retryAfterSeconds: HOUR / 1000,
    });
  }

  if (!checkPassword(password)) {
    if (dbOk) {
      try {
        await supa('login_attempts', { method: 'POST', body: [{ ip }], prefer: 'return=minimal' });
      } catch { /* best-effort */ }
    }
    const left = dbOk ? MAX_ATTEMPTS - (attempts.length + 1) : null;
    return json(res, 401, {
      error: 'Wrong password' + (left !== null && left > 0 ? ` — ${left} attempt${left === 1 ? '' : 's'} left this hour` : ''),
    });
  }

  // successful login: forget this IP's failed attempts
  if (dbOk) {
    try { await supa(`login_attempts?ip=eq.${encodeURIComponent(ip)}`, { method: 'DELETE' }); } catch { /* best-effort */ }
  }

  return json(res, 200, { token: makeToken(), expiresInHours: 12 });
}

export default on(adminLogin);
