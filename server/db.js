// Supabase REST (PostgREST) client — plain fetch, no SDK, no dependencies.

const get = name => (process.env[name] || '').trim();

export class DbError extends Error {
  // status: HTTP status to answer with; expose: the message may be shown to the caller
  constructor(status, message, expose = false) {
    super(message);
    this.status = status;
    this.expose = expose;
  }
}

const isMissingTable = e => e instanceof DbError && (e.code === '42P01' || /does not exist/i.test(e.message));

export function requireEnv(...names) {
  const missing = names.filter(n => !get(n));
  if (missing.length) {
    throw new DbError(500, `Server is not configured yet: missing environment variable(s) ${missing.join(', ')}. Add them in Vercel → Project → Settings → Environment Variables, then redeploy.`, true);
  }
}

// path is a PostgREST path such as 'products?select=*&order=sort.asc'.
// Never interpolate raw user input into it — use eqNum()/eqStr() from inputs.js.
//   opts.role    'service' (default) | 'anon' (goes through the public RLS policies)
//   opts.method  GET | POST | PATCH | DELETE
//   opts.body    value to send as JSON
//   opts.prefer  Prefer header (default: return=representation)
//   opts.timeoutMs
export async function supa(path, opts = {}) {
  const role = opts.role || 'service';
  const key = role === 'anon' ? get('SUPABASE_ANON_KEY') : get('SUPABASE_SERVICE_ROLE_KEY');
  const base = get('SUPABASE_URL');
  if (!base) throw new DbError(500, 'SUPABASE_URL env is not set', true);
  if (!key) throw new DbError(500, `SUPABASE_${role === 'anon' ? 'ANON_KEY' : 'SERVICE_ROLE_KEY'} env is not set`, true);

  let r;
  try {
    r = await fetch(`${base.replace(/\/+$/, '')}/rest/v1/${path}`, {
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
    throw new DbError(502, 'Could not reach the database' + (e && e.name === 'TimeoutError' ? ' (timeout)' : ''));
  }

  // 204 and some DELETE responses have no body at all
  const type = r.headers.get('content-type') || '';
  const text = type.includes('json') ? await r.text() : '';
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }

  if (!r.ok) {
    if (r.status === 401 || r.status === 403) {
      throw new DbError(502, `Database refused the ${role} key (HTTP ${r.status}). Check SUPABASE_${role === 'anon' ? 'ANON_KEY' : 'SERVICE_ROLE_KEY'} and that supabase/schema.sql has been run.`);
    }
    // a failing database (5xx upstream) is an outage, not a bad request
    const status = r.status >= 500 ? 502 : r.status;
    const detail = data && (data.message || data.hint) ? String(data.message || data.hint) : text;
    const err = new DbError(status, `Database error ${r.status}: ${detail.slice(0, 200)}`);
    err.code = data && data.code;
    throw err;
  }
  return data;
}

export { isMissingTable };
