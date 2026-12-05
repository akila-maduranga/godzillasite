// Shared helpers for all Godzilla Cinegraph API endpoints.
// Runs as a Vercel serverless function (Node runtime).

function json(res, status, body) {
  res.status(status).json(body);
}

// Supabase REST calls via fetch — no SDK dependency needed on Vercel.
const SUPA_URL = process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;

function supaHeaders(role = 'service') {
  const key = role === 'anon' ? ANON_KEY : SERVICE_KEY;
  return {
    'apikey': key,
    'Authorization': `Bearer ${key}`,
    'Content-Type': 'application/json',
    'Prefer': 'return=representation',
  };
}

async function supa(path, opts = {}) {
  if (!SUPA_URL) throw new Error('SUPABASE_URL env is not set');
  const role = opts.role || 'service';
  const key = role === 'anon' ? ANON_KEY : SERVICE_KEY;
  if (!key) throw new Error(`SUPABASE_${role === 'anon' ? 'ANON_KEY' : 'SERVICE_ROLE_KEY'} env is not set`);
  const url = `${SUPA_URL}/rest/v1/${path}`;
  const r = await fetch(url, {
    method: opts.method || 'GET',
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!r.ok) {
    const text = await r.text();
    throw Object.assign(new Error(`supabase ${r.status}: ${text.slice(0, 300)}`), { status: r.status });
  }
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : null;
}

// ---- admin auth -------------------------------------------------------
// ADMIN_PASSWORD comes from Vercel env. We exchange it for a signed,
// expiring session token (HMAC-SHA256) — the password itself is never
// stored client-side.

const crypto = require('crypto');

function b64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function hmac(payload) {
  return crypto.createHmac('sha256', process.env.ADMIN_PASSWORD).update(payload).digest();
}

function makeToken(ttlMs = 12 * 3600 * 1000) {
  const exp = Date.now() + ttlMs;
  const payload = JSON.stringify({ role: 'admin', exp });
  const data = b64url(payload);
  return `${data}.${b64url(hmac(data))}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return false;
  const [data, sig] = token.split('.');
  const expected = b64url(hmac(data));
  const a = Buffer.from(sig), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    return Date.now() < exp;
  } catch { return false; }
}

function isAdmin(req) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  return verifyToken(token);
}

// constant-time-ish password compare
function checkPassword(sent) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real || !sent) return false;
  const a = crypto.createHash('sha256').update(String(sent)).digest();
  const b = crypto.createHash('sha256').update(String(real)).digest();
  return crypto.timingSafeEqual(a, b);
}

function bad(res, status, message) {
  return json(res, status, { error: message });
}

// ---- input hygiene -----------------------------------------------------
// PostgREST filters are URL query params, not SQL — but an un-encoded value
// can still smuggle extra operators (&or=, commas, etc.). Always build
// filter paths with eqNum/eqStr and never interpolate raw user input.

// numeric id (autoincrement tables) — must be a positive integer
function eqNum(id, field = 'id') {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw Object.assign(new Error('invalid id'), { status: 400 });
  return `${field}=eq.${n}`;
}

// string id (slug tables) — restrict to a safe charset AND encode
function eqStr(id, field = 'id') {
  const s = String(id);
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(s)) throw Object.assign(new Error('invalid id'), { status: 400 });
  return `${field}=eq.${encodeURIComponent(s)}`;
}

// limit for query strings — clamp to a sane positive integer
function qLimit(raw, max = 200, dflt = 100) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return dflt;
  return Math.min(max, n);
}

// safe URL for href/src fields (blocks javascript:, vbscript:, etc.)
function safeUrl(u) {
  const s = String(u || '').trim();
  if (!s) return null;
  if (/^https?:\/\//i.test(s)) return s.slice(0, 500);
  if (/^\//.test(s)) return s.slice(0, 500);              // site-relative
  return null;
}

// plain text fields: coerce, strip control chars, clamp length
function clean(s, max = 500) {
  return String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .slice(0, max);
}

module.exports = { json, supa, makeToken, verifyToken, isAdmin, checkPassword, bad, eqNum, eqStr, qLimit, safeUrl, clean };
