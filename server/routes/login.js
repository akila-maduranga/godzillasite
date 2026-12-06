// POST /api/admin-login — exchange ADMIN_PASSWORD for a signed 12h session token.
// Rate-limited: 3 failed attempts, then the IP is blocked for 12 hours
// (tracked in Supabase, so the block survives cold starts and regions).
import { envStatus } from '../env.js';
import { checkPassword, makeToken } from '../auth.js';
import { clean } from '../inputs.js';
import { allow, json, readBody } from '../http.js';
import { LOGIN_BLOCK_MS, recentLoginFailures, recordLoginFailure, clearLoginFailures } from '../repo.js';

const MAX_ATTEMPTS = 3; // a block starts after 3 wrong passwords

export async function handler(req, res) {
  allow(req, res, ['POST']);

  // A missing password variable used to surface as an opaque 500. Say what is wrong instead.
  if (!envStatus().adminPassword) {
    return json(res, 500, { error: 'ADMIN_PASSWORD is not configured on the server. Add it in Vercel → Project → Settings → Environment Variables (Production, Preview, Development), then redeploy.' });
  }

  const password = readBody(req).password;
  if (typeof password !== 'string' || !password) return json(res, 400, { error: 'Password is required' });

  // ---- rate limit: 3 failed attempts per network ----
  const ip = clean(String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown', 80);
  let attempts = [];
  let tracked = true;
  try {
    attempts = await recentLoginFailures(ip);
  } catch {
    // table missing or database down — fail open rather than lock the admin out
    tracked = false;
  }

  if (tracked && attempts.length >= MAX_ATTEMPTS) {
    const last = attempts.map(a => new Date(a.created_at).getTime()).sort((a, b) => a - b).pop();
    const retryAfterSeconds = Math.max(1, Math.ceil((last + LOGIN_BLOCK_MS - Date.now()) / 1000));
    return json(res, 429, {
      error: `Too many failed attempts from your network — it is blocked for 12 hours after 3 wrong passwords. Try again in ${Math.ceil(retryAfterSeconds / 3600)} hour(s), or contact the site owner to clear the block.`,
      retryAfterSeconds,
    });
  }

  if (!checkPassword(password)) {
    if (tracked) await recordLoginFailure(ip).catch(() => {});
    const left = tracked ? MAX_ATTEMPTS - (attempts.length + 1) : null;
    return json(res, 401, {
      error: 'Wrong password' + (left > 0
        ? ` — ${left} attempt${left === 1 ? '' : 's'} left before your network is blocked for 12 hours`
        : left === 0 ? ' — your network is now blocked for 12 hours' : ''),
    });
  }

  // successful login: forget this network's failed attempts
  if (tracked) await clearLoginFailures(ip).catch(() => {});
  return json(res, 200, { token: makeToken(), expiresInHours: 12 });
}
