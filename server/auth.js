// Admin auth: the password is exchanged once for an HMAC-SHA256 signed
// session token (12h). The password itself never leaves the server.
import crypto from 'node:crypto';

const b64url = buf => Buffer.from(buf).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
const secret = () => process.env.ADMIN_PASSWORD || '';

function hmac(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest();
}

export function makeToken(ttlMs = 12 * 3600 * 1000) {
  const data = b64url(JSON.stringify({ role: 'admin', exp: Date.now() + ttlMs }));
  return `${data}.${b64url(hmac(data))}`;
}

export function verifyToken(token) {
  if (!secret() || typeof token !== 'string' || !token.includes('.')) return false;
  const [data, sig] = token.split('.');
  const expected = b64url(hmac(data));
  const a = Buffer.from(sig), b = Buffer.from(expected);
  // compare the printed signatures: same length, constant time
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString());
    return Number.isFinite(exp) && Date.now() < exp;
  } catch { return false; }
}

export function isAdmin(req) {
  const auth = (req.headers && req.headers.authorization) || '';
  return auth.startsWith('Bearer ') && verifyToken(auth.slice(7).trim());
}

// constant-time password compare (compares digests, so lengths never leak)
export function checkPassword(sent) {
  const real = secret();
  if (!real || typeof sent !== 'string') return false;
  const a = crypto.createHash('sha256').update(sent).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}
