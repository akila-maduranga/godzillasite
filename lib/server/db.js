// Supabase REST (PostgREST) client — plain fetch, no SDK.
import { bad } from './http.js';

const SUPABASE_URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

export function envStatus() {
  return {
    supabaseUrl: Boolean(SUPABASE_URL),
    anonKey: Boolean(ANON_KEY),
    serviceRoleKey: Boolean(SERVICE_KEY),
    adminPassword: Boolean(process.env.ADMIN_PASSWORD),
  };
}

export class SupaError extends Error {
  constructor(status, message, expose = false) {
    super(message);
    this.status = status;
    this.expose = expose;
  }
}

function keyFor(role) {
  return role === 'anon' ? ANON_KEY : SERVICE_KEY;
}

// path is a PostgREST path such as 'products?select=*&order=sort.asc'.
// Never interpolate raw user input into it — use eqNum()/eqStr() from inputs.js.
export async function supa(path, opts = {}) {
  const role = opts.role || 'service';
  const key = keyFor(role);
  if (!SUPABASE_URL) throw new SupaError(500, 'SUPABASE_URL env is not set', true);
  if (!key) throw new SupaError(500, `SUPABASE_${role === 'anon' ? 'ANON_KEY' : 'SERVICE_ROLE_KEY'} env is not set`, true);
  let r;
  try {
    r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      method: opts.method || 'GET',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: opts.prefer || 'return=representation',
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: AbortSignal.timeout(opts.timeoutMs || 8000),
    });
  } catch (e) {
    throw new SupaError(502, 'Could not reach the database' + (e && e.name === 'TimeoutError' ? ' (timeout)' : ''));
  }
  if (!r.ok) {
    const text = await r.text().catch(() => '');
    throw new SupaError(r.status === 401 || r.status === 403 ? 502 : r.status, `Database error ${r.status}: ${text.slice(0, 200)}`);
  }
  if (r.status === 204 || opts.method === 'DELETE') {
    // DELETE may or may not return a body depending on the Prefer header
    const ct = r.headers.get('content-type') || '';
    return ct.includes('json') ? r.json() : null;
  }
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : null;
}

// Report a missing/invalid configuration as a clear JSON error.
export function requireEnv(res, ...names) {
  const missing = names.filter(n => !process.env[n]);
  if (!missing.length) return true;
  bad(res, 500, `Server is not configured yet: missing environment variable(s) ${missing.join(', ')}. Add them in Vercel → Project → Settings → Environment Variables, then redeploy.`);
  return false;
}
