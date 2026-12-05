// Small HTTP helpers shared by every API function.

function json(res, status, body) {
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).json(body);
}

function bad(res, status, message, extra) {
  return json(res, status, { error: message, ...(extra || {}) });
}

// Vercel parses JSON bodies for us; be defensive about anything else
// (empty body, a raw string, an array) so a malformed request never throws.
function readBody(req) {
  const b = req && req.body;
  if (b == null) return {};
  if (typeof b === 'string') {
    try { const v = JSON.parse(b); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; }
    catch { return {}; }
  }
  return typeof b === 'object' && !Array.isArray(b) ? b : {};
}

// Wrap a handler so an unexpected exception becomes a JSON error response
// instead of Vercel's generic "500 FUNCTION_INVOCATION_FAILED" HTML page.
function on(handler) {
  return async function vercelHandler(req, res) {
    try {
      await handler(req, res);
    } catch (e) {
      console.error(`[api] ${req.method} ${req.url} failed:`, e && e.stack ? e.stack : e);
      if (res.headersSent) return res.end();
      const status = Number(e && e.status);
      const isClient = Number.isInteger(status) && status >= 400 && status < 500;
      return bad(res, isClient ? status : 500,
        isClient || (e && e.expose) ? String(e.message) : 'Internal server error. If this keeps happening, check that SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY and ADMIN_PASSWORD are set in Vercel and that the Supabase schema.sql has been run.');
    }
  };
}

export { json, bad, readBody, on };
