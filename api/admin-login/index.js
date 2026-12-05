// POST /api/admin-login — exchange ADMIN_PASSWORD for a signed 12h session token.
// Rate-limited: 3 failed attempts, then the IP is blocked for 12 hours
// (tracked in Supabase, so the block survives cold starts and regions).
import { json, bad, readBody, on } from '../../lib/server/http.js';
import { supa, envStatus } from '../../lib/server/db.js';
import { checkPassword, makeToken } from '../../lib/server/auth.js';
import { clean } from '../../lib/server/inputs.js';

const BLOCK_MS = 12 * 3600 * 1000; // a block lasts 12 hours
const MAX_ATTEMPTS = 3;             // ... after 3 failed passwords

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
    // count failures within the 12h block window
    const since = new Date(Date.now() - BLOCK_MS).toISOString();
    const rows = await supa('login_attempts?select=ip,created_at&ip=eq.'
      + encodeURIComponent(ip) + '&created_at=gte.' + encodeURIComponent(since));
    attempts = Array.isArray(rows) ? rows : [];
  } catch {
    // table missing or database down — fail open rather than lock the admin out
    dbOk = false;
  }

  if (dbOk && attempts.length >= MAX_ATTEMPTS) {
    // 3 failures already recorded -> this IP is blocked for the rest of the
    // 12-hour window (measured from its most recent failed attempt)
    const last = attempts.map(a => new Date(a.created_at).getTime()).sort((a, b) => a - b).pop();
    const retryAfterSeconds = Math.max(1, Math.ceil((last + BLOCK_MS - Date.now()) / 1000));
    return json(res, 429, {
      error: `Too many failed attempts from your network — it is blocked for 12 hours after 3 wrong passwords. Try again in ${Math.ceil(retryAfterSeconds / 3600)} hour(s), or contact the site owner to clear the block.`,
      retryAfterSeconds,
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
      error: 'Wrong password' + (left !== null && left > 0
        ? ` — ${left} attempt${left === 1 ? '' : 's'} left before your network is blocked for 12 hours`
        : (left === 0 ? ' — your network is now blocked for 12 hours' : '')),
    });
  }

  // successful login: forget this IP's failed attempts
  if (dbOk) {
    try { await supa(`login_attempts?ip=eq.${encodeURIComponent(ip)}`, { method: 'DELETE' }); } catch { /* best-effort */ }
  }

  return json(res, 200, { token: makeToken(), expiresInHours: 12 });
}

export default on(adminLogin);
