// POST /api/admin-login — exchange ADMIN_PASSWORD for a signed session token.
// Rate-limited: max 3 failed attempts per IP per hour, tracked in Supabase.
export default async function handler(req, res) {
  const { checkPassword, makeToken, bad, json, supa } = require('./_lib');
  if (req.method !== 'POST') return bad(res, 405, 'POST only');

  const { password } = req.body || {};
  if (!process.env.ADMIN_PASSWORD) return bad(res, 500, 'ADMIN_PASSWORD env is not configured on the server');

  // ---- rate limit: 3 failed attempts per IP per hour ----
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const HOUR = 3600 * 1000;
  let attempts = [];
  let dbOk = true;
  try {
    const since = new Date(Date.now() - HOUR).toISOString();
    const rows = await supa('login_attempts?select=ip,created_at&ip=eq.'
      + encodeURIComponent(ip) + '&created_at=gte.' + encodeURIComponent(since), { role: 'service' });
    attempts = rows || [];
  } catch (e) {
    // table missing or DB down — fail open but never leak DB errors
    dbOk = false;
  }

  if (dbOk && attempts.length >= 3) {
    return json(res, 429, {
      error: 'Too many failed attempts from your network. Try again in an hour.',
      retryAfterSeconds: HOUR / 1000,
    });
  }

  if (!checkPassword(password)) {
    if (dbOk) {
      try { await supa('login_attempts', { method: 'POST', body: [{ ip }] }); } catch (e) { /* best-effort */ }
    }
    const left = dbOk ? 3 - (attempts.length + 1) : null;
    return json(res, 401, {
      error: 'Wrong password' + (dbOk && left !== null && left > 0 ? ` — ${left} attempt${left === 1 ? '' : 's'} left this hour` : ''),
    });
  }

  return json(res, 200, { token: makeToken(), expiresInHours: 12 });
}
