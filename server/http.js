// Small HTTP helpers shared by every API function.

// An error with an HTTP status. Messages of 4xx errors and of errors marked
// `expose` are safe to show to the caller; anything else becomes a generic 500.
export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.expose = status >= 400 && status < 500;
  }
}

export const fail = (status, message) => { throw new HttpError(status, message); };

// Check the request method; answers 405 (with Allow) otherwise.
export function allow(req, res, methods) {
  if (methods.includes(req.method)) return;
  res.setHeader('Allow', methods.join(', '));
  fail(405, `${methods.join(', ')} only`);
}

export function json(res, status, body, headers = {}) {
  // setHeader + end (not writeHead): behaves the same on Vercel's response
  // object and on a plain Node response
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

// Vercel parses JSON bodies for us; be defensive about anything else (empty
// body, a raw string, an array) so a malformed request never throws.
export function readBody(req) {
  const b = req && req.body;
  if (b == null) return {};
  if (typeof b === 'string') {
    try { const v = JSON.parse(b); return isObject(v) ? v : {}; } catch { return {}; }
  }
  return isObject(b) ? b : {};
}

const isObject = v => v && typeof v === 'object' && !Array.isArray(v);

const GENERIC_500 = 'Internal server error. If this keeps happening, check that SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and ADMIN_PASSWORD are set in Vercel and that supabase/schema.sql has been run in the Supabase SQL editor.';

// Wrap a handler so an unexpected exception becomes a JSON error response
// instead of Vercel's generic "500 FUNCTION_INVOCATION_FAILED" HTML page.
export function on(handler) {
  return async function vercelHandler(req, res) {
    try {
      await handler(req, res);
    } catch (e) {
      const status = Number(e && e.status);
      const client = Number.isInteger(status) && status >= 400 && status < 500;
      // a public request that could not be saved because the database is unreachable
      const offline = !client && status === 502;
      if (!client) console.error(`[api] ${req.method} ${req.url} failed:`, e && e.stack ? e.stack : e);
      if (res.headersSent) return res.end();
      if (offline) return json(res, 503, { error: 'The site database is unreachable right now, so nothing was saved. Please try again in a few minutes, or send your request by email or WhatsApp.', offline: true });
      return json(res, client ? status : 500, { error: client || (e && e.expose) ? String(e.message) : GENERIC_500 });
    }
  };
}
